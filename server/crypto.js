import crypto from "node:crypto";

// Uploaded files are stored on disk encrypted (AES-256-GCM) so that raw
// filesystem/backup access does not expose message attachments in plain
// text. This is at-rest encryption with a server-held key — not end-to-end
// encryption between users, since the server still needs to decrypt files
// to serve them to authorized conversation members.
const ALGO = "aes-256-gcm";
const IV_LEN = 12; // recommended for GCM

export function encryptBuffer(key, plain) {
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  // layout: [iv(12)][tag(16)][ciphertext]
  return Buffer.concat([iv, tag, enc]);
}

export function decryptBuffer(key, blob) {
  const iv = blob.subarray(0, IV_LEN);
  const tag = blob.subarray(IV_LEN, IV_LEN + 16);
  const enc = blob.subarray(IV_LEN + 16);
  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]);
}
