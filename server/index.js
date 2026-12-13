import express from "express";
import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { db, jwtSecret, DATA_DIR, UPLOAD_DIR } from "./db.js";
import { escapeLikeTerm } from "./search.js";

const PORT = process.env.PORT || 3001;
const HOST = process.env.HOST || "0.0.0.0";
const SECRET = jwtSecret();
const MAX_UPLOAD = 15 * 1024 * 1024;
const MAX_VIDEO_UPLOAD = 200 * 1024 * 1024;
const MAX_AVATAR_UPLOAD = 5 * 1024 * 1024;
const MAX_ROOM = 8; // WebRTC mesh: every peer connects to every other peer
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, "..", "dist");

const app = express();
app.disable("x-powered-by");

// Explicit origin allowlist for hosted web clients and Capacitor mobile apps.
// Set CORS_ORIGINS to comma-separated exact origins in production.
const configuredOrigins = String(process.env.CORS_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean);
const allowedOrigins = new Set(configuredOrigins.length ? configuredOrigins : [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:3001",
  "http://127.0.0.1:3001",
  "https://localhost",
  "http://localhost",
  "capacitor://localhost"
]);
const originAllowed = (origin, requestHost) => {
  if (!origin) return true;
  if (allowedOrigins.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    const sameHost = parsed.host.toLowerCase() === String(requestHost || "").toLowerCase();
    return sameHost && (parsed.protocol === "http:" || parsed.protocol === "https:");
  } catch {
    return false;
  }
};
app.use((req, res, next) => {
  // CORS is required for API calls, not for same-site frontend assets.
  // Do not block index.html, JavaScript, CSS, fonts, or other static files
  // just because a browser sends an Origin that is not in the API allowlist.
  const isApiRequest = req.path === "/api" || req.path.startsWith("/api/");
  if (!isApiRequest) return next();

  const origin = req.headers.origin;
  if (!originAllowed(origin, req.get("host"))) return res.status(403).json({ error: "مبدأ اتصال مجاز نیست." });
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization,Content-Type,X-Device-ID");
    res.setHeader("Access-Control-Max-Age", "600");
  }
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
});
app.use(express.json({ limit: "100kb" }));
app.use((req, res, next) => { res.setHeader("X-Content-Type-Options", "nosniff"); next(); });

/* ---------- helpers ---------- */
const now = () => Date.now();
const q = {
  userById: db.prepare("SELECT id, username, name, last_seen, avatar_stored, avatar_mime FROM users WHERE id=?"),
  userByName: db.prepare("SELECT * FROM users WHERE username=?"),
  members: db.prepare("SELECT m.user_id, m.last_read, u.username, u.name, u.last_seen, u.avatar_stored FROM members m JOIN users u ON u.id=m.user_id WHERE m.conv_id=?"),
  isMember: db.prepare("SELECT 1 FROM members WHERE conv_id=? AND user_id=?"),
  convsOf: db.prepare("SELECT c.* FROM convs c JOIN members m ON m.conv_id=c.id WHERE m.user_id=? ORDER BY c.id"),
  convById: db.prepare("SELECT * FROM convs WHERE id=?"),
  lastMsg: db.prepare("SELECT id FROM messages WHERE conv_id=? ORDER BY id DESC LIMIT 1"),
  unread: db.prepare("SELECT COUNT(*) n FROM messages WHERE conv_id=? AND id>? AND sender_id<>?"),
  msgById: db.prepare("SELECT m.*, f.name f_name, f.mime f_mime, f.size f_size FROM messages m LEFT JOIN files f ON f.id=m.file_id WHERE m.id=?"),
  msgsPage: db.prepare("SELECT m.*, f.name f_name, f.mime f_mime, f.size f_size FROM messages m LEFT JOIN files f ON f.id=m.file_id WHERE m.conv_id=? AND m.id<? ORDER BY m.id DESC LIMIT ?"),
  contacts: db.prepare("SELECT DISTINCT m2.user_id id FROM members m1 JOIN members m2 ON m1.conv_id=m2.conv_id WHERE m1.user_id=? AND m2.user_id<>?"),
};

function msgOut(r) {
  return {
    id: r.id, convId: r.conv_id, senderId: r.sender_id, text: r.text, createdAt: r.created_at,
    file: r.file_id ? { id: r.file_id, name: r.f_name, mime: r.f_mime, size: r.f_size } : null,
  };
}
function convOut(c, userId) {
  const members = q.members.all(c.id).map(m => ({
    id: m.user_id, username: m.username, name: m.name, avatarUrl: m.avatar_stored ? `/api/avatars/${m.user_id}` : null, lastRead: m.last_read,
    online: isOnline(m.user_id), lastSeen: m.last_seen,
  }));
  const me = members.find(m => m.id === userId);
  const last = q.msgsPage.all(c.id, Number.MAX_SAFE_INTEGER, 1)[0];
  return {
    id: c.id, type: c.type, title: c.title, createdAt: c.created_at, members,
    lastMessage: last ? msgOut(last) : null,
    unread: me ? q.unread.get(c.id, me.lastRead, userId).n : 0,
  };
}
const signToken = u => jwt.sign({ id: u.id, role: "user" }, SECRET, { expiresIn: "30d" });
const userOut = u => ({ id: u.id, username: u.username, name: u.name, avatarUrl: u.avatar_stored ? `/api/avatars/${u.id}` : null });

const DEVICE_RE = /^[a-zA-Z0-9_-]{16,128}$/;
function deviceIdFrom(req) {
  return String(req.headers["x-device-id"] || req.query.d || "");
}
function licenseState(licenseId) {
  return db.prepare("SELECT id,status,expires_at,max_devices FROM licenses WHERE id=?").get(licenseId);
}
function licenseIsValid(license) {
  return !!license && license.status === "active" && (!license.expires_at || license.expires_at > now());
}
function enrollDevice(licenseId, deviceId) {
  const existing = db.prepare("SELECT id FROM license_activations WHERE license_id=? AND device_id=?").get(licenseId, deviceId);
  if (existing) return true;
  const license = licenseState(licenseId);
  if (!licenseIsValid(license)) return false;
  const result = db.prepare(`INSERT INTO license_activations(license_id,device_id,activated_at)
    SELECT ?,?,? WHERE
      (SELECT COUNT(*) FROM license_activations WHERE license_id=?) <
      (SELECT max_devices FROM licenses WHERE id=? AND status='active' AND (expires_at IS NULL OR expires_at>?))`)
    .run(licenseId, deviceId, now(), licenseId, licenseId, now());
  return result.changes === 1;
}
function auth(req, res, next) {
  const h = req.headers.authorization || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : req.query.t;
  try {
    const { id, role } = jwt.verify(token, SECRET);
    if (role && role !== "user") throw new Error("wrong token type");
    const u = db.prepare("SELECT id, username, name, last_seen, avatar_stored, avatar_mime, is_blocked, license_id FROM users WHERE id=?").get(id);
    if (!u || u.is_blocked) throw new Error("no active user");
    if (u.license_id) {
      const deviceId = deviceIdFrom(req);
      if (!DEVICE_RE.test(deviceId) || !licenseIsValid(licenseState(u.license_id)) ||
          !db.prepare("SELECT 1 FROM license_activations WHERE license_id=? AND device_id=?").get(u.license_id, deviceId)) {
        return res.status(403).json({ error: "لایسنس این دستگاه معتبر نیست یا منقضی شده است." });
      }
    }
    req.user = u; next();
  } catch { res.status(401).json({ error: "نیاز به ورود دارید." }); }
}

const attempts = new Map(); // simple brute-force throttle: ip+username -> {n, t}
function throttled(key) {
  const a = attempts.get(key);
  if (!a || now() - a.t > 10 * 60 * 1000) return false;
  return a.n >= 10;
}
function failed(key) {
  const a = attempts.get(key);
  if (!a || now() - a.t > 10 * 60 * 1000) attempts.set(key, { n: 1, t: now() });
  else a.n++;
}

/* ---------- auth routes ---------- */
const normUser = s => String(s || "").trim().replace(/^@/, "").toLowerCase();
const USER_RE = /^[a-z0-9_]{3,20}$/;

app.post("/api/register", async (req, res) => {
  const username = normUser(req.body.username);
  const name = String(req.body.name || "").trim().slice(0, 30);
  const password = String(req.body.password || "");
  const licenseKey = String(req.body.licenseKey || "").trim().toUpperCase();
  const deviceId = deviceIdFrom(req);
  if (!USER_RE.test(username)) return res.status(400).json({ error: "نام کاربری باید ۳ تا ۲۰ حرف انگلیسی، عدد یا _ باشد." });
  if (!name) return res.status(400).json({ error: "نام نمایشی را وارد کنید." });
  if (password.length < 6 || password.length > 100) return res.status(400).json({ error: "رمز عبور باید حداقل ۶ کاراکتر باشد." });
  if (!DEVICE_RE.test(deviceId)) return res.status(400).json({ error: "شناسه دستگاه معتبر نیست؛ برنامه را یک‌بار تازه‌سازی کنید." });
  if (!licenseKey) return res.status(400).json({ error: "برای ساخت حساب، کلید لایسنس را وارد کنید." });
  if (q.userByName.get(username)) return res.status(409).json({ error: "این نام کاربری قبلاً گرفته شده است." });
  const keyHash = crypto.createHash("sha256").update(licenseKey).digest("hex");
  const license = db.prepare("SELECT * FROM licenses WHERE key_hash=?").get(keyHash);
  if (!licenseIsValid(license)) return res.status(403).json({ error: "کلید لایسنس نامعتبر، لغوشده یا منقضی است." });
  const hash = await bcrypt.hash(password, 10);
  try {
    const userId = db.transaction(() => {
      if (!enrollDevice(license.id, deviceId)) throw new Error("ظرفیت دستگاه‌های این لایسنس تکمیل شده است.");
      return db.prepare("INSERT INTO users(username,name,pass,created_at,license_id) VALUES(?,?,?,?,?)")
        .run(username, name, hash, now(), license.id).lastInsertRowid;
    })();
    const u = q.userById.get(userId);
    res.json({ token: signToken(u), user: userOut(u) });
  } catch (error) {
    if (String(error.message).includes("UNIQUE")) return res.status(409).json({ error: "این نام کاربری قبلاً گرفته شده است." });
    return res.status(403).json({ error: error.message || "فعال‌سازی لایسنس انجام نشد." });
  }
});

app.post("/api/login", async (req, res) => {
  const username = normUser(req.body.username);
  const key = req.ip + "|" + username;
  if (throttled(key)) return res.status(429).json({ error: "تلاش‌های ناموفق زیاد بود. چند دقیقه بعد دوباره امتحان کنید." });
  const u = q.userByName.get(username);
  const ok = u && await bcrypt.compare(String(req.body.password || ""), u.pass);
  if (!ok) { failed(key); return res.status(401).json({ error: "نام کاربری یا رمز عبور اشتباه است." }); }
  const deviceId = deviceIdFrom(req);
  if (u.license_id) {
    if (!DEVICE_RE.test(deviceId)) return res.status(400).json({ error: "شناسه دستگاه معتبر نیست؛ برنامه را تازه‌سازی کنید." });
    if (!licenseIsValid(licenseState(u.license_id))) return res.status(403).json({ error: "لایسنس این حساب لغو شده یا منقضی است." });
    try {
      if (!enrollDevice(u.license_id, deviceId)) return res.status(403).json({ error: "ظرفیت دستگاه‌های لایسنس تکمیل شده است." });
    } catch { return res.status(403).json({ error: "فعال‌سازی این دستگاه انجام نشد." }); }
  }
  attempts.delete(key);
  res.json({ token: signToken(u), user: userOut(u) });
});

app.get("/api/me", auth, (req, res) => res.json({ user: userOut(req.user) }));
app.patch("/api/me", auth, (req, res) => {
  const name = String(req.body.name || "").trim().slice(0, 30);
  if (!name) return res.status(400).json({ error: "نام نمایشی را وارد کنید." });
  db.prepare("UPDATE users SET name=? WHERE id=?").run(name, req.user.id);
  res.json({ user: userOut(q.userById.get(req.user.id)) });
});


app.post("/api/me/avatar", auth, express.raw({ type: () => true, limit: MAX_AVATAR_UPLOAD }), (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "فایل تصویر خالی است." });
  const mime = String(req.query.mime || "").toLowerCase();
  const allowed = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
  if (!allowed.has(mime)) return res.status(415).json({ error: "فرمت عکس باید JPG، PNG، WEBP یا GIF باشد." });
  const stored = crypto.randomBytes(20).toString("hex");
  fs.writeFileSync(path.join(UPLOAD_DIR, stored), req.body);
  const old = req.user.avatar_stored;
  db.prepare("UPDATE users SET avatar_stored=?, avatar_mime=? WHERE id=?").run(stored, mime, req.user.id);
  if (old) fs.rmSync(path.join(UPLOAD_DIR, old), { force: true });
  res.json({ user: userOut(q.userById.get(req.user.id)) });
});
app.delete("/api/me/avatar", auth, (req, res) => {
  const old = req.user.avatar_stored;
  db.prepare("UPDATE users SET avatar_stored=NULL, avatar_mime=NULL WHERE id=?").run(req.user.id);
  if (old) fs.rmSync(path.join(UPLOAD_DIR, old), { force: true });
  res.json({ user: userOut(q.userById.get(req.user.id)) });
});
app.get("/api/avatars/:id", auth, (req, res) => {
  const target = q.userById.get(Number(req.params.id));
  if (!target || !target.avatar_stored) return res.status(404).end();
  res.setHeader("Cache-Control", "private, max-age=300");
  res.setHeader("Content-Type", target.avatar_mime || "application/octet-stream");
  res.sendFile(path.join(UPLOAD_DIR, target.avatar_stored));
});

app.get("/api/config", auth, (req, res) => {
  const iceServers = [{ urls: (process.env.STUN_URLS || "stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302").split(",") }];
  if (process.env.TURN_URL) {
    iceServers.push({ urls: process.env.TURN_URL.split(","), username: process.env.TURN_USER, credential: process.env.TURN_PASS });
  }
  res.json({ iceServers });
});

app.get("/api/users", auth, (req, res) => {
  const s = normUser(req.query.q);
  if (!s) return res.json({ users: [] });
  const like = "%" + s.replace(/[%_]/g, "") + "%";
  const rows = db.prepare("SELECT id, username, name FROM users WHERE id<>? AND (username LIKE ? OR lower(name) LIKE ?) ORDER BY username LIMIT 20").all(req.user.id, like, like);
  res.json({ users: rows });
});

/* ---------- conversations ---------- */
app.get("/api/conversations", auth, (req, res) => {
  res.json({ conversations: q.convsOf.all(req.user.id).map(c => convOut(c, req.user.id)) });
});

app.post("/api/conversations", auth, (req, res) => {
  const me = req.user.id;
  let conv;
  if (req.body.type === "dm") {
    const other = Number(req.body.userId);
    if (!other || other === me || !q.userById.get(other)) return res.status(400).json({ error: "کاربر نامعتبر است." });
    const key = [me, other].sort((a, b) => a - b).join("-");
    conv = db.prepare("SELECT * FROM convs WHERE dm_key=?").get(key);
    if (!conv) {
      const id = db.transaction(() => {
        const i = db.prepare("INSERT INTO convs(type,dm_key,created_by,created_at) VALUES('dm',?,?,?)").run(key, me, now()).lastInsertRowid;
        const ins = db.prepare("INSERT INTO members(conv_id,user_id) VALUES(?,?)");
        ins.run(i, me); ins.run(i, other);
        return i;
      })();
      conv = q.convById.get(id);
      pushConv(conv);
    }
  } else if (req.body.type === "group") {
    const title = String(req.body.title || "").trim().slice(0, 40);
    const ids = [...new Set((req.body.memberIds || []).map(Number))].filter(i => i && i !== me && q.userById.get(i));
    if (!title) return res.status(400).json({ error: "اسم گروه را وارد کنید." });
    if (!ids.length) return res.status(400).json({ error: "حداقل یک عضو انتخاب کنید." });
    if (ids.length > 49) return res.status(400).json({ error: "حداکثر ۵۰ عضو." });
    const id = db.transaction(() => {
      const i = db.prepare("INSERT INTO convs(type,title,created_by,created_at) VALUES('group',?,?,?)").run(title, me, now()).lastInsertRowid;
      const ins = db.prepare("INSERT INTO members(conv_id,user_id) VALUES(?,?)");
      ins.run(i, me); ids.forEach(u => ins.run(i, u));
      return i;
    })();
    conv = q.convById.get(id);
    pushConv(conv);
  } else return res.status(400).json({ error: "نوع گفتگو نامعتبر است." });
  res.json({ conversation: convOut(conv, me) });
});

app.get("/api/conversations/:id/messages", auth, (req, res) => {
  const id = Number(req.params.id);
  if (!q.isMember.get(id, req.user.id)) return res.status(403).json({ error: "دسترسی ندارید." });
  const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
  const rows = q.msgsPage.all(id, before, 50).reverse();
  res.json({ messages: rows.map(msgOut), hasMore: rows.length === 50 });
});

app.get("/api/conversations/:id/search", auth, (req, res) => {
  const id = Number(req.params.id);
  if (!q.isMember.get(id, req.user.id)) return res.status(403).json({ error: "دسترسی ندارید." });
  const term = String(req.query.q || "").trim().slice(0, 100);
  if (term.length < 2) return res.json({ messages: [] });
  const escaped = escapeLikeTerm(term);
  const messages = db.prepare(`SELECT id,conv_id,sender_id,text,created_at FROM messages
    WHERE conv_id=? AND text LIKE ? ESCAPE '\\\\' ORDER BY id DESC LIMIT 50`)
    .all(id, `%${escaped}%`)
    .map(row => ({ id: row.id, convId: row.conv_id, senderId: row.sender_id, text: row.text, createdAt: row.created_at }));
  res.json({ messages });
});

app.get("/api/conversations/:id/files", auth, (req, res) => {
  const id = Number(req.params.id);
  if (!q.isMember.get(id, req.user.id)) return res.status(403).json({ error: "دسترسی ندارید." });
  const rows = db.prepare("SELECT id, name, mime, size, created_at FROM files WHERE conv_id=? ORDER BY id DESC LIMIT 30").all(id);
  res.json({ files: rows.map(f => ({ id: f.id, name: f.name, mime: f.mime, size: f.size, createdAt: f.created_at })) });
});

app.post("/api/conversations/:id/upload", auth, express.raw({ type: () => true, limit: MAX_UPLOAD }), (req, res) => {
  const id = Number(req.params.id);
  if (!q.isMember.get(id, req.user.id)) return res.status(403).json({ error: "دسترسی ندارید." });
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "فایل خالی است." });
  const name = path.basename(String(req.query.name || "file")).slice(0, 120) || "file";
  const stored = crypto.randomBytes(16).toString("hex");
  fs.writeFileSync(path.join(UPLOAD_DIR, stored), req.body);
  const fid = db.prepare("INSERT INTO files(conv_id,uploader_id,name,mime,size,stored,created_at) VALUES(?,?,?,?,?,?,?)")
    .run(id, req.user.id, name, String(req.query.mime || "").slice(0, 100), req.body.length, stored, now()).lastInsertRowid;
  const m = addMessage(id, req.user.id, "", fid);
  res.json({ message: m });
});

/* ---------- shared friends-space video gallery ---------- */
app.get("/api/community/videos", auth, (req, res) => {
  const rows = db.prepare("SELECT v.id, v.uploader_id, v.name, v.mime, v.size, v.created_at, u.name uploader_name FROM community_videos v JOIN users u ON u.id=v.uploader_id ORDER BY v.created_at DESC LIMIT 100").all();
  res.json({ videos: rows.map(v => ({ id: v.id, uploaderId: v.uploader_id, uploaderName: v.uploader_name, name: v.name, mime: v.mime, size: v.size, createdAt: v.created_at })) });
});
app.post("/api/community/videos/upload", auth, express.raw({ type: () => true, limit: MAX_VIDEO_UPLOAD }), (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "فایل ویدیو خالی است." });
  const mime = String(req.query.mime || "").toLowerCase().slice(0, 100);
  const allowed = new Set(["video/mp4", "video/webm", "video/quicktime", "video/ogg", "video/x-matroska"]);
  if (!allowed.has(mime)) return res.status(415).json({ error: "فرمت مجاز: MP4، WebM، MOV، OGG یا MKV." });
  const name = path.basename(String(req.query.name || "video")).slice(0, 120) || "video";
  const stored = crypto.randomBytes(20).toString("hex");
  fs.writeFileSync(path.join(UPLOAD_DIR, stored), req.body);
  const id = db.prepare("INSERT INTO community_videos(uploader_id,name,mime,size,stored,created_at) VALUES(?,?,?,?,?,?)")
    .run(req.user.id, name, mime, req.body.length, stored, now()).lastInsertRowid;
  res.json({ video: { id, uploaderId: req.user.id, uploaderName: req.user.name, name, mime, size: req.body.length, createdAt: now() } });
});
app.delete("/api/community/videos/:id", auth, (req, res) => {
  const video = db.prepare("SELECT * FROM community_videos WHERE id=?").get(Number(req.params.id));
  if (!video) return res.status(404).json({ error: "ویدیو پیدا نشد." });
  if (video.uploader_id !== req.user.id) return res.status(403).json({ error: "فقط آپلودکننده می‌تواند این ویدیو را حذف کند." });
  db.prepare("DELETE FROM community_videos WHERE id=?").run(video.id);
  fs.rmSync(path.join(UPLOAD_DIR, video.stored), { force: true });
  res.json({ ok: true });
});
app.get("/api/community/videos/:id/file", auth, (req, res) => {
  const video = db.prepare("SELECT * FROM community_videos WHERE id=?").get(Number(req.params.id));
  if (!video) return res.status(404).end();
  res.setHeader("Content-Type", video.mime);
  res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(video.name)}`);
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.sendFile(path.join(UPLOAD_DIR, video.stored));
});


/* ---------- shared media player inside calls ---------- */
const CALL_MEDIA_TYPES = new Set([
  "image/jpeg", "image/png", "image/gif", "image/webp",
  "audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav",
  "audio/ogg", "audio/aac", "audio/mp4", "audio/flac",
  "audio/webm", "audio/x-m4a",
  "video/mp4", "video/webm", "video/ogg",
  "video/quicktime", "video/x-matroska"
]);

app.post("/api/call-media/:code/upload", auth,
  express.raw({ type: () => true, limit: MAX_VIDEO_UPLOAD }),
  (req, res) => {
    const code = String(req.params.code || "").toLowerCase();
    const peerId = String(req.query.peerId || "");
    if (!CODE_RE.test(code) || !peerId) return res.status(400).json({ error: "اطلاعات اتاق نامعتبر است." });

    const room = rooms.get(code);
    const peer = room?.get(peerId);
    if (!room || !peer || peer.ws.room !== code || peer.ws.user.id !== req.user.id) {
      return res.status(403).json({ error: "برای آپلود باید عضو فعال همین تماس باشید." });
    }
    if (!Buffer.isBuffer(req.body) || !req.body.length) {
      return res.status(400).json({ error: "فایل انتخاب‌شده خالی است." });
    }

    const mime = String(req.query.mime || "").toLowerCase().slice(0, 100);
    if (!CALL_MEDIA_TYPES.has(mime)) {
      return res.status(415).json({ error: "فرمت این فایل پشتیبانی نمی‌شود." });
    }

    const name = path.basename(String(req.query.name || "media")).slice(0, 150) || "media";
    const stored = crypto.randomBytes(20).toString("hex");

    try {
      if (room.media) clearCallMedia(room, code);
      fs.writeFileSync(path.join(UPLOAD_DIR, stored), req.body);

      const id = db.prepare(
        "INSERT INTO call_media(room_code,owner_id,owner_peer_id,name,mime,size,stored,created_at) VALUES(?,?,?,?,?,?,?,?)"
      ).run(code, req.user.id, peerId, name, mime, req.body.length, stored, now()).lastInsertRowid;

      res.json({
        media: {
          id, roomCode: code, ownerId: req.user.id,
          ownerPeerId: peerId, ownerName: req.user.name,
          name, mime, size: req.body.length
        }
      });
    } catch (err) {
      fs.rmSync(path.join(UPLOAD_DIR, stored), { force: true });
      throw err;
    }
  }
);

app.get("/api/call-media/:id/file", auth, (req, res) => {
  const media = db.prepare("SELECT * FROM call_media WHERE id=?").get(Number(req.params.id));
  if (!media) return res.status(404).end();

  const room = rooms.get(media.room_code);
  const isMember = room && [...room.values()].some(peer =>
    peer.ws.room === media.room_code && peer.ws.user.id === req.user.id
  );
  if (!isMember) return res.status(403).json({ error: "شما عضو فعال این تماس نیستید." });

  res.setHeader("Content-Type", media.mime);
  res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(media.name)}`);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.sendFile(path.join(UPLOAD_DIR, media.stored));
});

app.use((err, req, res, next) => {
  if (err && err.type === "entity.too.large") return res.status(413).json({ error: "حجم فایل از سقف مجاز بیشتر است (ویدیو حداکثر ۲۰۰ مگابایت)." });
  console.error(err); res.status(500).json({ error: "خطای سرور" });
});

const INLINE_OK = /^(image\/(png|jpe?g|gif|webp)|video\/(mp4|webm)|audio\/(mpeg|ogg|wav|webm))$/;
app.get("/api/files/:id", auth, (req, res) => {
  const f = db.prepare("SELECT * FROM files WHERE id=?").get(Number(req.params.id));
  if (!f || !q.isMember.get(f.conv_id, req.user.id)) return res.status(404).end();
  const inline = INLINE_OK.test(f.mime || "");
  res.setHeader("Content-Type", inline ? f.mime : "application/octet-stream");
  res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.sendFile(path.join(UPLOAD_DIR, f.stored));
});


/* ---------- super-admin bootstrap and protected management API ---------- */
const ADMIN_USERNAME = String(process.env.ADMIN_USERNAME || "").trim().toLowerCase();
const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || "");
if (ADMIN_USERNAME && ADMIN_PASSWORD && !db.prepare("SELECT id FROM admins LIMIT 1").get()) {
  const adminHash = await bcrypt.hash(ADMIN_PASSWORD, 12);
  db.prepare("INSERT INTO admins(username,password_hash,created_at) VALUES(?,?,?)").run(ADMIN_USERNAME, adminHash, now());
  console.log("Hi-Call: initial super-admin account created from environment.");
}
const adminByName = db.prepare("SELECT * FROM admins WHERE username=?");
const adminToken = a => jwt.sign({ id: a.id, role: "admin" }, SECRET, { expiresIn: "8h" });
function adminAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  try {
    const payload = jwt.verify(token, SECRET);
    if (payload.role !== "admin") throw new Error("wrong role");
    const admin = db.prepare("SELECT id,username,disabled FROM admins WHERE id=?").get(payload.id);
    if (!admin || admin.disabled) throw new Error("admin disabled");
    req.admin = admin;
    next();
  } catch { res.status(401).json({ error: "ورود مدیر معتبر نیست؛ دوباره وارد شوید." }); }
}
function adminLog(admin, action, details, req) {
  db.prepare("INSERT INTO admin_logs(admin_id,action,details,ip,created_at) VALUES(?,?,?,?,?)")
    .run(admin?.id || null, action, details ? JSON.stringify(details) : null, req.ip, now());
}
app.post("/api/admin/login", async (req, res) => {
  const username = String(req.body.username || "").trim().toLowerCase();
  const key = req.ip + "|admin:" + username;
  if (throttled(key)) return res.status(429).json({ error: "تلاش‌های ناموفق زیاد بود. چند دقیقه بعد دوباره امتحان کنید." });
  const admin = adminByName.get(username);
  const valid = admin && !admin.disabled && await bcrypt.compare(String(req.body.password || ""), admin.password_hash);
  if (!valid) {
    failed(key);
    return res.status(401).json({ error: "نام کاربری یا رمز مدیر اشتباه است." });
  }
  attempts.delete(key);
  db.prepare("UPDATE admins SET last_login_at=? WHERE id=?").run(now(), admin.id);
  adminLog(admin, "admin.login", null, req);
  res.json({ token: adminToken(admin), admin: { username: admin.username } });
});
app.get("/api/admin/me", adminAuth, (req, res) => res.json({ admin: { username: req.admin.username } }));
app.get("/api/admin/dashboard", adminAuth, async (req, res) => {
  const counts = {
    users: db.prepare("SELECT COUNT(*) n FROM users").get().n,
    blockedUsers: db.prepare("SELECT COUNT(*) n FROM users WHERE is_blocked=1").get().n,
    conversations: db.prepare("SELECT COUNT(*) n FROM convs").get().n,
    messages: db.prepare("SELECT COUNT(*) n FROM messages").get().n,
    files: db.prepare("SELECT COUNT(*) n FROM files").get().n,
    videos: db.prepare("SELECT COUNT(*) n FROM community_videos").get().n,
    activeLicenses: db.prepare("SELECT COUNT(*) n FROM licenses WHERE status='active' AND (expires_at IS NULL OR expires_at>?)").get(now()).n
  };
  const disk = await fs.promises.statfs(DATA_DIR).then(x => ({ total: x.blocks * x.bsize, free: x.bavail * x.bsize })).catch(() => null);
  res.json({ counts, onlineUsers: typeof sockets === "undefined" ? 0 : [...sockets.values()].filter(x => x.size).length,
    activeCalls: typeof rooms === "undefined" ? 0 : rooms.size,
    server: { uptime: Math.floor(process.uptime()), memoryUsed: process.memoryUsage().rss, memoryTotal: os.totalmem(),
      cpuCores: os.cpus().length, platform: process.platform, disk } });
});
app.get("/api/admin/users", adminAuth, (req, res) => {
  const search = String(req.query.q || "").trim().slice(0, 80);
  const like = "%" + search.replace(/[%_]/g, "") + "%";
  const users = db.prepare(`SELECT u.id,u.username,u.name,u.created_at,u.last_seen,u.is_blocked,
    (SELECT COUNT(*) FROM members m WHERE m.user_id=u.id) conversations
    FROM users u WHERE (?='' OR u.username LIKE ? OR lower(u.name) LIKE ?)
    ORDER BY u.id DESC LIMIT 200`).all(search, like, like);
  res.json({ users });
});
app.patch("/api/admin/users/:id/block", adminAuth, (req, res) => {
  const id = Number(req.params.id), blocked = req.body.blocked === true;
  const user = db.prepare("SELECT id,username FROM users WHERE id=?").get(id);
  if (!user) return res.status(404).json({ error: "کاربر پیدا نشد." });
  db.prepare("UPDATE users SET is_blocked=? WHERE id=?").run(blocked ? 1 : 0, id);
  adminLog(req.admin, blocked ? "user.block" : "user.unblock", { userId: id, username: user.username }, req);
  res.json({ ok: true, blocked });
});
app.get("/api/admin/licenses", adminAuth, (req, res) => {
  const licenses = db.prepare(`SELECT l.id,l.label,l.expires_at,l.max_devices,l.status,l.created_at,l.revoked_at,
    (SELECT COUNT(*) FROM license_activations a WHERE a.license_id=l.id) devices
    FROM licenses l ORDER BY l.id DESC LIMIT 200`).all();
  res.json({ licenses });
});
app.post("/api/admin/licenses", adminAuth, (req, res) => {
  const label = String(req.body.label || "").trim().slice(0, 80);
  const maxDevices = Math.max(1, Math.min(50, Number(req.body.maxDevices) || 1));
  const rawExpiresAt = req.body.expiresAt;
  const expiresAt = rawExpiresAt === null || rawExpiresAt === undefined || rawExpiresAt === "" ? null : Number(rawExpiresAt);
  if (!label || (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt <= now())))
    return res.status(400).json({ error: "عنوان و تاریخ انقضای معتبر وارد کنید." });
  const key = "HC-" + crypto.randomBytes(18).toString("hex").toUpperCase();
  const hash = crypto.createHash("sha256").update(key).digest("hex");
  const id = db.prepare("INSERT INTO licenses(key_hash,label,expires_at,max_devices,created_at) VALUES(?,?,?,?,?)")
    .run(hash, label, expiresAt, maxDevices, now()).lastInsertRowid;
  adminLog(req.admin, "license.create", { licenseId: id, label, maxDevices }, req);
  res.json({ license: { id, key, label, expires_at: expiresAt, max_devices: maxDevices, status: "active" } });
});
app.post("/api/admin/licenses/:id/revoke", adminAuth, (req, res) => {
  const id = Number(req.params.id);
  const result = db.prepare("UPDATE licenses SET status='revoked',revoked_at=? WHERE id=? AND status='active'").run(now(), id);
  if (!result.changes) return res.status(404).json({ error: "مجوز فعال پیدا نشد." });
  adminLog(req.admin, "license.revoke", { licenseId: id }, req);
  for (const peers of sockets.values()) {
    for (const ws of peers) if (ws.user?.license_id === id) ws.close(4001, "license revoked");
  }
  res.json({ ok: true });
});
app.get("/api/admin/logs", adminAuth, (req, res) => {
  const logs = db.prepare(`SELECT l.id,l.action,l.details,l.ip,l.created_at,a.username
    FROM admin_logs l LEFT JOIN admins a ON a.id=l.admin_id ORDER BY l.id DESC LIMIT 100`).all();
  res.json({ logs });
});

/* ---------- static frontend ---------- */
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST));
  app.get(/^(?!\/api|\/ws).*/, (req, res) => res.sendFile(path.join(DIST, "index.html")));
}

/* ---------- realtime ---------- */
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 64 * 1024, verifyClient: ({ origin, req }, callback) => {
    const allowed = originAllowed(origin, req.headers.host);
    callback(allowed, allowed ? 0 : 403, "origin not allowed");
  } });
const sockets = new Map(); // userId -> Set<ws>
const rooms = new Map();   // code -> Map<peerId, {ws, user}>
const watchRooms = new Map(); // code -> lightweight synchronized viewing rooms
const isOnline = id => (sockets.get(id)?.size || 0) > 0;
const send = (ws, obj) => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); };
const sendUser = (uid, obj) => sockets.get(uid)?.forEach(ws => send(ws, obj));
const memberIds = convId => q.members.all(convId).map(m => m.user_id);

function pushConv(conv) {
  memberIds(conv.id).forEach(uid => sendUser(uid, { t: "conv", conversation: convOut(conv, uid) }));
}
function addMessage(convId, senderId, text, fileId = null) {
  const id = db.prepare("INSERT INTO messages(conv_id,sender_id,text,file_id,created_at) VALUES(?,?,?,?,?)").run(convId, senderId, text, fileId, now()).lastInsertRowid;
  db.prepare("UPDATE members SET last_read=? WHERE conv_id=? AND user_id=?").run(id, convId, senderId);
  const m = msgOut(q.msgById.get(id));
  memberIds(convId).forEach(uid => sendUser(uid, { t: "message", message: m }));
  return m;
}
function broadcastPresence(userId, online) {
  const lastSeen = now();
  if (!online) db.prepare("UPDATE users SET last_seen=? WHERE id=?").run(lastSeen, userId);
  q.contacts.all(userId, userId).forEach(c => sendUser(c.id, { t: "presence", userId, online, lastSeen }));
}

function broadcastCallMedia(room, event) {
  if (room) room.forEach(peer => send(peer.ws, event));
}

function clearCallMedia(room, code, notify = true) {
  if (!room || !room.media) return;
  const media = room.media;
  const row = db.prepare("SELECT stored FROM call_media WHERE id=?").get(media.id);
  db.prepare("DELETE FROM call_media WHERE id=?").run(media.id);
  if (row?.stored) fs.rmSync(path.join(UPLOAD_DIR, row.stored), { force: true });
  room.media = null;
  if (notify) broadcastCallMedia(room, { t: "call-media", code, action: "stop" });
}

function leaveRoom(ws) {
  if (!ws.room) return;
  const room = rooms.get(ws.room);
  if (room) {
    if (room.media?.ownerPeerId === ws.peerId) clearCallMedia(room, ws.room);
    room.delete(ws.peerId);
    room.forEach(p => send(p.ws, { t: "room-peer-left", code: ws.room, peerId: ws.peerId }));
    if (!room.size) rooms.delete(ws.room);
  }
  ws.room = null;
}
const CODE_RE = /^[a-z0-9]{6,32}$/;
function watchMembers(room) { return [...room.peers].map(([id, peer]) => ({ id, name: peer.user.name })); }
function leaveWatchRoom(ws) {
  if (!ws.watchRoom) return;
  const code = ws.watchRoom, room = watchRooms.get(code);
  if (room) { room.peers.delete(ws.peerId); const members = watchMembers(room); room.peers.forEach(peer => send(peer, { t: "watch-member", room: code, members })); if (!room.peers.size) watchRooms.delete(code); }
  ws.watchRoom = null;
}

wss.on("connection", (ws, req) => {
  let user;
  try {
    const wsUrl = new URL(req.url, "http://x");
    const token = wsUrl.searchParams.get("token");
    const deviceId = wsUrl.searchParams.get("deviceId") || "";
    const payload = jwt.verify(token, SECRET);
    if (payload.role && payload.role !== "user") throw new Error();
    user = db.prepare("SELECT id,username,name,last_seen,avatar_stored,avatar_mime,is_blocked,license_id FROM users WHERE id=?").get(payload.id);
    if (!user || user.is_blocked) throw new Error();
    if (user.license_id && (!DEVICE_RE.test(deviceId) || !licenseIsValid(licenseState(user.license_id)) ||
        !db.prepare("SELECT 1 FROM license_activations WHERE license_id=? AND device_id=?").get(user.license_id, deviceId))) throw new Error();
  } catch { ws.close(4001, "unauthorized"); return; }

  ws.user = user; ws.peerId = crypto.randomBytes(6).toString("hex"); ws.room = null; ws.watchRoom = null; ws.alive = true;
  const first = !isOnline(user.id);
  if (!sockets.has(user.id)) sockets.set(user.id, new Set());
  sockets.get(user.id).add(ws);
  if (first) broadcastPresence(user.id, true);
  ws.on("pong", () => { ws.alive = true; });

  ws.on("message", raw => {
    let d; try { d = JSON.parse(raw); } catch { return; }
    const me = user.id;
    switch (d.t) {
      case "watch-join": {
        const code = String(d.room || "").toLowerCase();
        if (!CODE_RE.test(code)) return send(ws, { t: "watch-error", room: code, message: "کد اتاق نامعتبر است." });
        leaveWatchRoom(ws);
        let room = watchRooms.get(code);
        if (!room) watchRooms.set(code, room = { peers: new Map(), url: "", messages: [] });
        if (room.peers.size >= 20) return send(ws, { t: "watch-error", room: code, message: "ظرفیت اتاق (۲۰ نفر) تکمیل است." });
        room.peers.set(ws.peerId, ws); ws.watchRoom = code;
        send(ws, { t: "watch-state", room: code, url: room.url, messages: room.messages, members: watchMembers(room) });
        room.peers.forEach(peer => send(peer, { t: "watch-member", room: code, members: watchMembers(room) }));
        break;
      }
      case "watch-leave": leaveWatchRoom(ws); break;
      case "watch-sync": {
        const code = String(d.room || ""), room = watchRooms.get(code);
        if (!room || ws.watchRoom !== code) return;
        const action = ["load", "play", "pause", "seek", "speed", "quality"].includes(d.action) ? d.action : "";
        if (!action) return;
        const event = { t: "watch-sync", room: code, by: me, action };
        if (action === "load") {
          const url = String(d.url || "").slice(0, 2048);
          if (!/^https:\/\/(www\.)?(youtube\.com|youtu\.be|aparat\.com)\//i.test(url)) return;
          room.url = url; event.url = url;
        }
        if (action === "seek") event.seconds = Math.max(0, Math.min(86400, Number(d.seconds) || 0));
        if (action === "speed") event.value = [0.5, 0.75, 1, 1.25, 1.5, 2].includes(Number(d.value)) ? Number(d.value) : 1;
        if (action === "quality") event.value = ["default", "hd1080", "hd720", "large", "medium", "small"].includes(d.value) ? d.value : "default";
        room.peers.forEach(peer => send(peer, event));
        break;
      }
      case "watch-chat": {
        const code = String(d.room || ""), room = watchRooms.get(code);
        if (!room || ws.watchRoom !== code) return;
        const text = String(d.text || "").trim().slice(0, 500);
        if (!text) return;
        const message = { id: crypto.randomBytes(6).toString("hex"), name: user.name, text, at: now() };
        room.messages.push(message); if (room.messages.length > 80) room.messages.shift();
        room.peers.forEach(peer => send(peer, { t: "watch-chat", room: code, message }));
        break;
      }
      case "send": {
        const text = String(d.text || "").trim().slice(0, 4000);
        if (!text || !q.isMember.get(Number(d.convId), me)) return;
        addMessage(Number(d.convId), me, text);
        break;
      }
      case "read": {
        const cid = Number(d.convId);
        if (!q.isMember.get(cid, me)) return;
        const last = q.lastMsg.get(cid);
        if (!last) return;
        db.prepare("UPDATE members SET last_read=MAX(last_read,?) WHERE conv_id=? AND user_id=?").run(last.id, cid, me);
        memberIds(cid).forEach(uid => sendUser(uid, { t: "read", convId: cid, userId: me, messageId: last.id }));
        break;
      }
      case "typing": {
        const cid = Number(d.convId);
        if (!q.isMember.get(cid, me)) return;
        memberIds(cid).filter(u => u !== me).forEach(uid => sendUser(uid, { t: "typing", convId: cid, userId: me }));
        break;
      }
      case "call-invite": {
        const cid = Number(d.convId);
        if (!q.isMember.get(cid, me) || !CODE_RE.test(d.code)) return;
        let ringing = 0;
        memberIds(cid).filter(u => u !== me).forEach(uid => {
          if (isOnline(uid)) ringing++;
          sendUser(uid, { t: "call-invite", convId: cid, code: d.code, video: !!d.video, from: { id: me, name: user.name } });
        });
        send(ws, { t: "call-ringing", code: d.code, count: ringing });
        break;
      }
      case "call-cancel": {
        const cid = Number(d.convId);
        if (!q.isMember.get(cid, me)) return;
        memberIds(cid).filter(u => u !== me).forEach(uid => sendUser(uid, { t: "call-cancel", code: d.code }));
        break;
      }
      case "call-decline": {
        const cid = Number(d.convId);
        if (!q.isMember.get(cid, me)) return;
        memberIds(cid).filter(u => u !== me).forEach(uid => sendUser(uid, { t: "call-declined", code: d.code, userId: me }));
        sendUser(me, { t: "call-cancel", code: d.code }); // dismiss ringing on my other tabs
        break;
      }
      case "room-join": {
        if (!CODE_RE.test(d.code)) return;
        leaveRoom(ws);
        let room = rooms.get(d.code);
        if (!room) {
          room = new Map();
          room.callMessages = [];
          rooms.set(d.code, room);
        }
        if (!Array.isArray(room.callMessages)) room.callMessages = [];
        if (room.size >= MAX_ROOM) return send(ws, { t: "room-full", code: d.code });
        const peers = [...room].map(([peerId, p]) => ({ peerId, user: { id: p.ws.user.id, name: p.ws.user.name } }));
        room.set(ws.peerId, { ws });
        ws.room = d.code;
        send(ws, { t: "room-peers", code: d.code, you: ws.peerId, peers });
        send(ws, { t: "call-chat-state", code: d.code, messages: room.callMessages });
        if (room.media) send(ws, { t: "call-media", code: d.code, action: "state", media: room.media });
        room.forEach((p, pid) => pid !== ws.peerId && send(p.ws, { t: "room-peer-joined", code: d.code, peerId: ws.peerId, user: { id: me, name: user.name } }));
        break;
      }
      case "call-chat": {
        const code = ws.room;
        const room = rooms.get(code);
        if (!code || !room || !room.has(ws.peerId)) return;

        const text = String(d.text || "").trim().slice(0, 500);
        if (!text) return;

        if (!Array.isArray(room.callMessages)) room.callMessages = [];
        const message = {
          id: crypto.randomBytes(8).toString("hex"),
          senderId: me,
          name: user.name,
          text,
          createdAt: Date.now()
        };

        room.callMessages.push(message);
        if (room.callMessages.length > 100) room.callMessages.shift();

        room.forEach(peer => send(peer.ws, { t: "call-chat", code, message }));
        break;
      }
      case "call-media": {
        const code = ws.room;
        const room = rooms.get(code);
        if (!room || !code) return;
        const action = String(d.action || "");

        if (action === "load") {
          const id = Number(d.mediaId);
          const media = db.prepare("SELECT * FROM call_media WHERE id=? AND room_code=? AND owner_id=? AND owner_peer_id=?")
            .get(id, code, me, ws.peerId);
          if (!media) return;
          room.media = {
            id: media.id, roomCode: code, ownerId: me,
            ownerPeerId: ws.peerId, ownerName: user.name,
            name: media.name, mime: media.mime, size: media.size
          };
          broadcastCallMedia(room, { t: "call-media", code, action: "load", media: room.media });
          return;
        }

        if (!room.media || room.media.ownerPeerId !== ws.peerId) return;

        if (action === "stop") {
          clearCallMedia(room, code);
          return;
        }

        if (!["play", "pause", "seek"].includes(action)) return;
        const event = { t: "call-media", code, action, media: room.media };
        if (action === "seek") {
          const seconds = Number(d.seconds);
          event.seconds = Number.isFinite(seconds) ? Math.max(0, Math.min(86400, seconds)) : 0;
        }
        broadcastCallMedia(room, event);
        break;
      }
      case "room-leave": leaveRoom(ws); break;
      case "signal": {
        const room = rooms.get(ws.room);
        const target = room?.get(d.to);
        if (target) send(target.ws, { t: "signal", from: ws.peerId, data: d.data });
        break;
      }
    }
  });

  ws.on("close", () => {
    leaveRoom(ws);
    leaveWatchRoom(ws);
    const set = sockets.get(user.id);
    set.delete(ws);
    if (!set.size) { sockets.delete(user.id); broadcastPresence(user.id, false); }
  });
});

setInterval(() => {
  wss.clients.forEach(ws => {
    if (ws.user?.license_id && !licenseIsValid(licenseState(ws.user.license_id))) return ws.close(4001, "license inactive");
    if (!ws.alive) return ws.terminate();
    ws.alive = false; ws.ping();
  });
}, 30000);

server.listen(PORT, HOST, () => console.log(`Hi call server on http://localhost:${PORT}`));
