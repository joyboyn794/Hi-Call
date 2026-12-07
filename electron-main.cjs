const { app, BrowserWindow, session, shell, desktopCapturer, dialog } = require("electron");
const { spawn } = require("node:child_process");
const net = require("node:net");
const path = require("node:path");

const PORT = 3001;
const DEV_URL = "http://127.0.0.1:5173";
let mainWindow = null;
let serverProcess = null;
let quitting = false;

function waitForPort(port, timeout = 30000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const attempt = () => {
      const socket = net.createConnection({ host: "127.0.0.1", port });
      socket.once("connect", () => { socket.destroy(); resolve(); });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() - started > timeout) reject(new Error("Hi-Call server did not start."));
        else setTimeout(attempt, 350);
      });
    };
    attempt();
  });
}

function startBackend() {
  const serverEntry = app.isPackaged
    ? path.join(process.resourcesPath, "app.asar.unpacked", "server", "index.js")
    : path.join(app.getAppPath(), "server", "index.js");

  const dataDir = path.join(app.getPath("userData"), "data");
  serverProcess = spawn(process.execPath, [serverEntry], {
    cwd: app.getAppPath(),
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      PORT: String(PORT),
      DATA_DIR: dataDir
    },
    windowsHide: true,
    stdio: "ignore"
  });
  serverProcess.on("error", error => console.error("Could not start Hi-Call backend:", error));
  serverProcess.on("exit", code => {
    if (!quitting && code !== 0) console.error("Hi-Call backend exited:", code);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 980,
    minHeight: 680,
    title: "Hi-Call",
    backgroundColor: "#101215",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    const allowed = url.startsWith("http://127.0.0.1:3001/") ||
      (!app.isPackaged && url.startsWith(DEV_URL + "/"));
    if (!allowed) event.preventDefault();
  });
  mainWindow.on("closed", () => { mainWindow = null; });

  const target = app.isPackaged ? "http://127.0.0.1:" + PORT : DEV_URL;
  mainWindow.loadURL(target);
}

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(["media", "notifications", "clipboard-read", "clipboard-sanitized-write"].includes(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return ["media", "notifications", "clipboard-read", "clipboard-sanitized-write"].includes(permission);
  });

  // Let the user choose exactly one display when sharing their screen.
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false
      });
      if (!sources.length) {
        callback({});
        return;
      }
      if (sources.length === 1) {
        callback({ video: sources[0] });
        return;
      }
      const labels = sources.map((source, index) => {
        const detail = source.name && source.name !== "Entire Screen" ? ` — ${source.name}` : "";
        return `مانیتور ${index + 1}${detail}`;
      });
      const choice = await dialog.showMessageBox(mainWindow, {
        type: "question",
        title: "اشتراک‌گذاری صفحه",
        message: "کدام مانیتور را می‌خواهی به اشتراک بگذاری؟",
        buttons: [...labels, "لغو"],
        cancelId: labels.length,
        defaultId: 0,
        noLink: true
      });
      if (choice.response < 0 || choice.response >= sources.length) {
        callback({});
        return;
      }
      callback({ video: sources[choice.response] });
    } catch (error) {
      console.error("Screen source selection failed:", error);
      callback({});
    }
  });


  app.setAppUserModelId("com.hicall.desktop");
  try {
    // Development uses the already-running Node backend on port 3001.
    // This keeps Electron and the browser on the same local database.
    if (app.isPackaged) startBackend();
    await waitForPort(PORT);
    if (!app.isPackaged) await waitForPort(5173);
    createWindow();
  } catch (error) {
    console.error(error);
    app.quit();
  }

  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on("before-quit", () => {
  quitting = true;
  if (serverProcess && !serverProcess.killed) serverProcess.kill();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
