const { app, BrowserWindow, session, shell, desktopCapturer, utilityProcess, dialog } = require("electron");
const net = require("node:net");
const path = require("node:path");
const fs = require("node:fs");

const PORT = 3001;
const DEV_URL = "http://127.0.0.1:5173";
let mainWindow = null;
let serverProcess = null;
let quitting = false;

function assertPortAvailable(port) {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", error => {
      if (error.code === "EADDRINUSE") reject(new Error(`Hi-Call cannot start because port ${port} is already in use.`));
      else reject(error);
    });
    probe.listen(port, "127.0.0.1", () => probe.close(error => error ? reject(error) : resolve()));
  });
}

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

  const userDataDir = app.getPath("userData");
  const dataDir = path.join(userDataDir, "data");
  const logFile = path.join(userDataDir, "backend.log");
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.appendFileSync(logFile, "\n===== Hi-Call backend start " + new Date().toISOString() + " =====\n");
  serverProcess = utilityProcess.fork(serverEntry, [], {
    cwd: app.isPackaged ? path.dirname(serverEntry) : app.getAppPath(),
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: "127.0.0.1",
      DATA_DIR: dataDir
    },
    stdio: "pipe",
    serviceName: "Hi-Call Backend"
  });
  serverProcess.stdout?.on("data", chunk => {
    fs.appendFileSync(logFile, "[stdout] " + chunk.toString());
  });
  serverProcess.stderr?.on("data", chunk => {
    fs.appendFileSync(logFile, "[stderr] " + chunk.toString());
  });
  serverProcess.on("error", error => {
    fs.appendFileSync(logFile, "[process error] " + (error?.stack || error) + "\n");
  });
  serverProcess.on("exit", code => {
    fs.appendFileSync(logFile, "[exit] code=" + code + "\n");
    if (!quitting && code !== 0) console.error("Hi-Call backend exited:", code, "Log:", logFile);
  });
}

function chooseDisplay(sources) {
  return new Promise(resolve => {
    const cards = sources.map((source, index) => {
      const preview = source.thumbnail?.toDataURL() || "";
      const name = source.name && source.name !== "Entire Screen" ? source.name : `Display ${index + 1}`;
      return { index, preview, name };
    });
    const cardsHtml = cards.map(card => `
      <button class="display-card ${card.index === 0 ? "selected" : ""}" data-index="${card.index}" type="button" aria-pressed="${card.index === 0}">
        <div class="preview-wrap">
          ${card.preview ? `<img src="${card.preview}" alt="پیش‌نمایش مانیتور ${card.index + 1}">` : '<div class="preview-placeholder">پیش‌نمایش در دسترس نیست</div>'}
          <span class="screen-number">${card.index + 1}</span>
          <span class="check">✓</span>
        </div>
        <span class="card-title">مانیتور ${card.index + 1}</span>
        <span class="card-subtitle">${escapeHtml(card.name)}</span>
      </button>`).join("");

    const html = `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>اشتراک‌گذاری صفحه | Hi-Call</title>
<style>
*{box-sizing:border-box} body{margin:0;background:#101522;color:#f4f6fb;font-family:Tahoma,"Segoe UI",sans-serif}
.shell{padding:26px 28px 22px}.top{display:flex;align-items:center;gap:13px;margin-bottom:8px}
.logo{width:42px;height:42px;border-radius:13px;background:linear-gradient(135deg,#8b7cff,#5a8dff);display:grid;place-items:center;font-size:20px;font-weight:800;box-shadow:0 8px 24px #647bff40}
h1{font-size:19px;margin:0;font-weight:700}.hint{margin:0 0 20px;color:#9ba8bf;font-size:12px;line-height:1.8}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.display-card{position:relative;text-align:right;border:1px solid #2a354a;background:#171f30;color:#fff;border-radius:14px;padding:9px;cursor:pointer;transition:.16s;min-width:0}
.display-card:hover{border-color:#788bff;background:#1b2740;transform:translateY(-2px)}
.display-card.selected{border:2px solid #8b83ff;background:#202943;padding:8px;box-shadow:0 0 0 3px #8b83ff20}
.preview-wrap{height:126px;border-radius:8px;overflow:hidden;background:#0b101a;position:relative;display:grid;place-items:center}
.preview-wrap img{width:100%;height:100%;object-fit:contain}
.preview-placeholder{font-size:11px;color:#7f8ca3}
.screen-number{position:absolute;top:8px;right:8px;background:#0d1424d9;border:1px solid #ffffff30;border-radius:7px;padding:4px 8px;font-size:11px}
.check{display:none;position:absolute;left:8px;top:8px;background:#8b83ff;color:#fff;border-radius:50%;width:23px;height:23px;text-align:center;line-height:23px;font-weight:bold}
.selected .check{display:block}.card-title{display:block;font-size:13px;font-weight:700;margin:11px 3px 4px}.card-subtitle{display:block;font-size:10px;color:#9ba8bf;margin:0 3px 3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;direction:ltr;text-align:right}
.actions{display:flex;align-items:center;justify-content:space-between;margin-top:22px;gap:12px}
.note{font-size:10px;color:#7f8ca3}.buttons{display:flex;gap:9px}
button.action{border:0;border-radius:9px;padding:10px 18px;font-family:inherit;font-size:12px;cursor:pointer}
.cancel{background:#252f42;color:#c7d0df}.share{background:linear-gradient(135deg,#8b7cff,#647dff);color:white;font-weight:700;box-shadow:0 6px 18px #647dff35}
button:focus-visible{outline:2px solid #b4adff;outline-offset:3px}
</style></head>
<body><main class="shell">
<div class="top"><div class="logo">H</div><h1>اشتراک‌گذاری صفحه</h1></div>
<p class="hint">مانیتوری را که می‌خواهی با دیگران به اشتراک بگذاری انتخاب کن.</p>
<div class="grid">${cardsHtml}</div>
<div class="actions"><span class="note">فقط تصویر مانیتور انتخاب‌شده ارسال می‌شود.</span>
<div class="buttons"><button class="action cancel" id="cancel">لغو</button><button class="action share" id="share">اشتراک‌گذاری</button></div></div>
</main>
<script>
let selected=0;
const cards=[...document.querySelectorAll(".display-card")];
cards.forEach(card=>card.addEventListener("click",()=>{selected=Number(card.dataset.index);cards.forEach((item)=>{const active=item===card;item.classList.toggle("selected",active);item.setAttribute("aria-pressed",String(active));});}));
document.getElementById("share").addEventListener("click",()=>location.href="hicall-select://"+selected);
document.getElementById("cancel").addEventListener("click",()=>location.href="hicall-select://cancel");
document.addEventListener("keydown",event=>{if(event.key==="Escape")location.href="hicall-select://cancel";if(event.key==="Enter")location.href="hicall-select://"+selected;});
</script></body></html>`;

    const picker = new BrowserWindow({
      width: 620,
      height: 470,
      minWidth: 560,
      maxWidth: 620,
      minHeight: 440,
      maxHeight: 470,
      title: "اشتراک‌گذاری صفحه",
      parent: mainWindow || undefined,
      modal: Boolean(mainWindow),
      show: false,
      frame: false,
      resizable: false,
      backgroundColor: "#101522",
      autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    });

    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      if (!picker.isDestroyed()) picker.close();
      resolve(value);
    };
    picker.webContents.on("will-navigate", (event, url) => {
      if (!url.startsWith("hicall-select://")) return;
      event.preventDefault();
      const value = url.slice("hicall-select://".length);
      finish(value === "cancel" ? null : Number(value));
    });
    picker.on("closed", () => {
      if (!settled) { settled = true; resolve(null); }
    });
    picker.once("ready-to-show", () => picker.show());
    picker.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
  });
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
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
        thumbnailSize: { width: 480, height: 270 },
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

      const selectedIndex = await chooseDisplay(sources);
      if (selectedIndex === null || !sources[selectedIndex]) {
        callback({});
        return;
      }
      callback({ video: sources[selectedIndex] });
    } catch (error) {
      console.error("Screen source selection failed:", error);
      callback({});
    }
  });


  app.setAppUserModelId("com.hicall.desktop");
  try {
    // Development uses the already-running Node backend on port 3001.
    // This keeps Electron and the browser on the same local database.
    if (app.isPackaged) {
      await assertPortAvailable(PORT);
      startBackend();
    }
    await waitForPort(PORT);
    if (!app.isPackaged) await waitForPort(5173);
    createWindow();
  } catch (error) {
    console.error(error);
    if (app.isPackaged) dialog.showErrorBox("Hi-Call راه‌اندازی نشد", error.message);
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
