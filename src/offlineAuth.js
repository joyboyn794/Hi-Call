const USERS_KEY = "hicall_offline_users";
const SESSION_KEY = "hicall_offline_session";
const iterations = 120000;

function readUsers() {
  try { return JSON.parse(localStorage.getItem(USERS_KEY) || "[]"); }
  catch { return []; }
}
function normalizeUsername(value) { return String(value || "").trim().toLowerCase(); }
function toHex(bytes) { return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, "0")).join(""); }
async function passwordHash(password, salt) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, material, 256);
  return toHex(bits);
}
export async function registerOfflineAccount({ username, name, password }) {
  const handle = normalizeUsername(username);
  if (!/^[a-z0-9_]{3,24}$/.test(handle)) throw new Error("نام کاربری باید ۳ تا ۲۴ حرف انگلیسی، عدد یا _ باشد.");
  if (String(password || "").length < 6) throw new Error("رمز عبور باید حداقل ۶ کاراکتر باشد.");
  if (!String(name || "").trim()) throw new Error("نام نمایشی را وارد کن.");
  const users = readUsers();
  if (users.some(u => u.username === handle)) throw new Error("این نام کاربری قبلاً روی این گوشی ثبت شده است.");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const record = {
    id: Date.now(),
    username: handle,
    name: String(name).trim().slice(0, 30),
    salt: toHex(salt),
    passwordHash: await passwordHash(password, salt),
    createdAt: Date.now()
  };
  users.push(record);
  localStorage.setItem(USERS_KEY, JSON.stringify(users));
  const user = { id: record.id, username: record.username, name: record.name, avatar: record.name.slice(0, 1), color: "blue" };
  localStorage.setItem(SESSION_KEY, JSON.stringify(user));
  return user;
}
export async function loginOfflineAccount({ username, password }) {
  const handle = normalizeUsername(username);
  const record = readUsers().find(u => u.username === handle);
  if (!record) throw new Error("حسابی با این نام کاربری روی این گوشی پیدا نشد.");
  const salt = new Uint8Array(record.salt.match(/.{2}/g).map(x => parseInt(x, 16)));
  const hash = await passwordHash(password, salt);
  if (hash !== record.passwordHash) throw new Error("نام کاربری یا رمز عبور اشتباه است.");
  const user = { id: record.id, username: record.username, name: record.name, avatar: record.name.slice(0, 1), color: "blue" };
  localStorage.setItem(SESSION_KEY, JSON.stringify(user));
  return user;
}
