import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { escapeLikeTerm } from "./search.js";

test("escapeLikeTerm makes SQL LIKE wildcards literal", () => {
  assert.equal(escapeLikeTerm("100%_\\ok"), "100\\%\\_\\\\ok");
});

test("message search matches literal wildcard characters and stays in the conversation", t => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  db.exec(`CREATE TABLE messages(id INTEGER, conv_id INTEGER, text TEXT, created_at INTEGER);
    INSERT INTO messages VALUES
      (1, 7, 'price is 100% done', 1),
      (2, 7, 'under_score', 2),
      (3, 7, 'back\\slash', 3),
      (4, 8, 'price is 100% done', 4);`);

  const search = db.prepare("SELECT id FROM messages WHERE conv_id=? AND text LIKE ? ESCAPE '\\' ORDER BY id DESC LIMIT 50");
  const idsFor = term => search.all(7, `%${escapeLikeTerm(term)}%`).map(row => row.id);
  assert.deepEqual(idsFor("100%"), [1]);
  assert.deepEqual(idsFor("_score"), [2]);
  assert.deepEqual(idsFor("\\slash"), [3]);
  assert.deepEqual(idsFor("missing"), []);
  assert.deepEqual(search.all(8, `%${escapeLikeTerm("100%")}%`).map(row => row.id), [4]);
});
