import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { useStandaloneAuthState } from "../src/database/authSqlite.js";

async function tempDb() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "onyx-auth-integrity-"));
  return { dir, dbPath: path.join(dir, "database.db") };
}

function seed(dbPath, value) {
  const db = new Database(dbPath);
  try {
    db.exec(
      "CREATE TABLE IF NOT EXISTS AuthState (key TEXT PRIMARY KEY NOT NULL, value TEXT)"
    );
    db.prepare("INSERT INTO AuthState (key, value) VALUES (?, ?)").run(
      "creds.json",
      value
    );
  } finally {
    db.close();
  }
}

test("unreadable creds are never overwritten with fresh credentials", async () => {
  const { dir, dbPath } = await tempDb();
  try {
    seed(dbPath, "{broken");
    await assert.rejects(
      () => useStandaloneAuthState(dbPath),
      /unreadable creds\.json/
    );
    const db = new Database(dbPath, { readonly: true, fileMustExist: true });
    try {
      const row = db
        .prepare("SELECT value FROM AuthState WHERE key = ?")
        .get("creds.json");
      assert.equal(row.value, "{broken");
    } finally {
      db.close();
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("a missing creds row still initializes a fresh auth state", async () => {
  const { dir, dbPath } = await tempDb();
  try {
    const backend = await useStandaloneAuthState(dbPath);
    try {
      const db = new Database(dbPath, { readonly: true, fileMustExist: true });
      try {
        const row = db
          .prepare("SELECT value FROM AuthState WHERE key = ?")
          .get("creds.json");
        assert.ok(row?.value);
        assert.doesNotThrow(() => JSON.parse(row.value));
      } finally {
        db.close();
      }
    } finally {
      backend.close();
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
