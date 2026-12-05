import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { getDbIntegrity } from "../src/database/dbIntegrity.js";

async function workspace(credsValue = '{"me":{"id":"1"}}') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "onyx-db-integrity-"));
  const dbPath = path.join(dir, "database.db");
  const backupPath = path.join(dir, "backups");
  await fs.mkdir(backupPath);
  const db = new Database(dbPath);
  try {
    db.exec(`
      CREATE TABLE AuthState (key TEXT PRIMARY KEY NOT NULL, value TEXT);
      CREATE TABLE BotKV (key TEXT PRIMARY KEY NOT NULL, value TEXT);
    `);
    if (credsValue !== null) {
      db.prepare("INSERT INTO AuthState (key, value) VALUES (?, ?)").run(
        "creds.json",
        credsValue
      );
    }
  } finally {
    db.close();
  }
  return { dir, dbPath, backupPath };
}

test("a healthy database reports ok with parseable credentials", async () => {
  const { dir, dbPath, backupPath } = await workspace();
  try {
    await fs.writeFile(path.join(backupPath, "backup-x.json"), "{}");
    await fs.writeFile(path.join(backupPath, "database-x.db"), "db");
    const info = await getDbIntegrity({ dbPath, backupPath });
    assert.equal(info.state, "ok");
    assert.equal(info.integrity, "ok");
    assert.equal(info.creds, "present");
    assert.equal(info.exists, true);
    assert.equal(info.backups.count, 1);
    assert.equal(info.backups.dbCopies, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("unreadable credentials are reported without failing the check", async () => {
  const { dir, dbPath, backupPath } = await workspace("{broken");
  try {
    const info = await getDbIntegrity({ dbPath, backupPath });
    assert.equal(info.integrity, "ok");
    assert.equal(info.creds, "unreadable");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("a missing database is reported instead of thrown", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "onyx-db-missing-"));
  try {
    const info = await getDbIntegrity({
      dbPath: path.join(dir, "absent.db"),
      backupPath: path.join(dir, "backups"),
    });
    assert.equal(info.exists, false);
    assert.equal(info.state, "missing");
    assert.equal(info.integrity, "unavailable");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("a non-sqlite file is reported as unreadable", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "onyx-db-garbage-"));
  const dbPath = path.join(dir, "database.db");
  try {
    await fs.writeFile(dbPath, "this is not a sqlite database");
    const info = await getDbIntegrity({
      dbPath,
      backupPath: path.join(dir, "backups"),
    });
    assert.ok(["unreadable", "corrupt"].includes(info.state));
    assert.equal(info.creds, "unknown");
    assert.ok(info.messages.length > 0);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
