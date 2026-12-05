import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The server reads DATA_DIR / JWT_SECRET at import time, so they must be set
// *before* server/index.js (and its db.js dependency) is ever imported.
// Each test run gets its own throwaway SQLite data directory.
let app, db, UPLOAD_DIR, dataDir;
let uniq = 0;
const nextUser = () => `user${Date.now().toString(36)}${uniq++}`;

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hicall-test-"));
  process.env.DATA_DIR = dataDir;
  process.env.JWT_SECRET = "test-secret-not-for-prod";
  ({ app } = await import("../server/index.js"));
  ({ db, UPLOAD_DIR } = await import("../server/db.js"));
});

afterAll(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function registerUser(password = "secret1") {
  const username = nextUser();
  const res = await request(app)
    .post("/api/register")
    .send({ username, name: username, password });
  return res.body;
}

describe("auth", () => {
  it("registers a new user and returns a token", async () => {
    const { body, status } = await request(app)
      .post("/api/register")
      .send({ username: "alice_t", name: "Alice", password: "secret1" });
    expect(status).toBe(200);
    expect(body.token).toBeTruthy();
    expect(body.user.username).toBe("alice_t");
  });

  it("rejects a duplicate username", async () => {
    await request(app).post("/api/register").send({ username: "bob_t", name: "Bob", password: "secret1" });
    const res = await request(app).post("/api/register").send({ username: "bob_t", name: "Bob2", password: "secret1" });
    expect(res.status).toBe(409);
  });

  it("rejects an invalid username shape", async () => {
    const res = await request(app).post("/api/register").send({ username: "ab", name: "X", password: "secret1" });
    expect(res.status).toBe(400);
  });

  it("rejects login with a wrong password", async () => {
    await request(app).post("/api/register").send({ username: "carol_t", name: "Carol", password: "secret1" });
    const res = await request(app).post("/api/login").send({ username: "carol_t", password: "wrong-pass" });
    expect(res.status).toBe(401);
  });

  it("logs in with the correct password", async () => {
    const res = await request(app).post("/api/login").send({ username: "carol_t", password: "secret1" });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeTruthy();
  });

  it("blocks protected routes without a token", async () => {
    const res = await request(app).get("/api/me");
    expect(res.status).toBe(401);
  });
});

describe("conversations & messages", () => {
  it("creates a dm conversation between two users and lists it for both", async () => {
    const a = await registerUser();
    const b = await registerUser();

    const create = await request(app)
      .post("/api/conversations")
      .set("Authorization", `Bearer ${a.token}`)
      .send({ type: "dm", userId: b.user.id });
    expect(create.status).toBe(200);
    expect(create.body.conversation.type).toBe("dm");

    const listA = await request(app).get("/api/conversations").set("Authorization", `Bearer ${a.token}`);
    const listB = await request(app).get("/api/conversations").set("Authorization", `Bearer ${b.token}`);
    expect(listA.body.conversations.map(c => c.id)).toContain(create.body.conversation.id);
    expect(listB.body.conversations.map(c => c.id)).toContain(create.body.conversation.id);
  });

  it("rejects a dm with a non-existent user", async () => {
    const a = await registerUser();
    const res = await request(app)
      .post("/api/conversations")
      .set("Authorization", `Bearer ${a.token}`)
      .send({ type: "dm", userId: 999999 });
    expect(res.status).toBe(400);
  });

  it("denies message history to a non-member", async () => {
    const a = await registerUser();
    const b = await registerUser();
    const outsider = await registerUser();
    const conv = await request(app)
      .post("/api/conversations")
      .set("Authorization", `Bearer ${a.token}`)
      .send({ type: "dm", userId: b.user.id });

    const res = await request(app)
      .get(`/api/conversations/${conv.body.conversation.id}/messages`)
      .set("Authorization", `Bearer ${outsider.token}`);
    expect(res.status).toBe(403);
  });
});

describe("file upload (at-rest encryption)", () => {
  it("stores uploads encrypted on disk and serves back the original bytes", async () => {
    const a = await registerUser();
    const b = await registerUser();
    const conv = await request(app)
      .post("/api/conversations")
      .set("Authorization", `Bearer ${a.token}`)
      .send({ type: "dm", userId: b.user.id });
    const convId = conv.body.conversation.id;

    const content = Buffer.from("hello hi-call, this should stay secret on disk");
    const upload = await request(app)
      .post(`/api/conversations/${convId}/upload`)
      .query({ name: "hello.txt", mime: "text/plain" })
      .set("Authorization", `Bearer ${a.token}`)
      .set("Content-Type", "application/octet-stream")
      .send(content);
    expect(upload.status).toBe(200);
    const fileId = upload.body.message.file.id;

    // The bytes on disk must not equal the plaintext we uploaded — this is
    // the actual proof that at-rest encryption is happening, not just that
    // the round trip "looks" encrypted.
    const row = db.prepare("SELECT stored FROM files WHERE id=?").get(fileId);
    const rawOnDisk = fs.readFileSync(path.join(UPLOAD_DIR, row.stored));
    expect(rawOnDisk.equals(content)).toBe(false);
    expect(rawOnDisk.includes(content)).toBe(false);

    // But a member of the conversation can still download the original file.
    const download = await request(app)
      .get(`/api/files/${fileId}`)
      .set("Authorization", `Bearer ${a.token}`);
    expect(download.status).toBe(200);
    // Non-inlineable mimes (text/plain here) come back as application/octet-stream,
    // which supertest buffers into res.body rather than res.text.
    expect(Buffer.from(download.body).equals(content)).toBe(true);
  });

  it("denies file access to users outside the conversation", async () => {
    const a = await registerUser();
    const b = await registerUser();
    const outsider = await registerUser();
    const conv = await request(app)
      .post("/api/conversations")
      .set("Authorization", `Bearer ${a.token}`)
      .send({ type: "dm", userId: b.user.id });

    const upload = await request(app)
      .post(`/api/conversations/${conv.body.conversation.id}/upload`)
      .query({ name: "secret.txt", mime: "text/plain" })
      .set("Authorization", `Bearer ${a.token}`)
      .set("Content-Type", "application/octet-stream")
      .send(Buffer.from("top secret"));
    const fileId = upload.body.message.file.id;

    const res = await request(app)
      .get(`/api/files/${fileId}`)
      .set("Authorization", `Bearer ${outsider.token}`);
    expect(res.status).toBe(404);
  });
});

describe("registration throttling", () => {
  it("locks out further registrations from the same IP after repeated duplicate attempts", async () => {
    const username = nextUser();
    await request(app).post("/api/register").send({ username, name: "X", password: "secret1" });
    let lastStatus;
    for (let i = 0; i < 12; i++) {
      const res = await request(app).post("/api/register").send({ username, name: "X", password: "secret1" });
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });
});
