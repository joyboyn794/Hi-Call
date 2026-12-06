import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const DATA_DIR = process.env.DATA_DIR || path.resolve("data");
export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new Database(path.join(DATA_DIR, "hicall.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  pass TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER, avatar_stored TEXT, avatar_mime TEXT
);
CREATE TABLE IF NOT EXISTS convs(
  id INTEGER PRIMARY KEY, type TEXT NOT NULL, title TEXT, dm_key TEXT UNIQUE,
  created_by INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS members(
  conv_id INTEGER NOT NULL REFERENCES convs(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  last_read INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(conv_id, user_id)
);
CREATE TABLE IF NOT EXISTS messages(
  id INTEGER PRIMARY KEY, conv_id INTEGER NOT NULL REFERENCES convs(id) ON DELETE CASCADE,
  sender_id INTEGER NOT NULL, text TEXT NOT NULL DEFAULT '', file_id INTEGER, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_msg_conv ON messages(conv_id, id);
CREATE TABLE IF NOT EXISTS files(
  id INTEGER PRIMARY KEY, conv_id INTEGER NOT NULL, uploader_id INTEGER NOT NULL,
  name TEXT NOT NULL, mime TEXT, size INTEGER, stored TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS community_videos(
  id INTEGER PRIMARY KEY, uploader_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  stored TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_community_videos_created ON community_videos(created_at DESC);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
`);

// Upgrade existing local databases without deleting user data.
const userColumns = db.prepare("PRAGMA table_info(users)").all().map(column => column.name);
if (!userColumns.includes("avatar_stored")) db.exec("ALTER TABLE users ADD COLUMN avatar_stored TEXT");
if (!userColumns.includes("avatar_mime")) db.exec("ALTER TABLE users ADD COLUMN avatar_mime TEXT");

export function jwtSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const row = db.prepare("SELECT value FROM meta WHERE key='jwt_secret'").get();
  if (row) return row.value;
  const v = crypto.randomBytes(48).toString("hex");
  db.prepare("INSERT INTO meta(key,value) VALUES('jwt_secret',?)").run(v);
  return v;
}
