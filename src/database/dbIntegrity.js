import fs from "fs/promises";
import os from "os";
import path from "path";
import config from "../../config.js";

const CACHE_MS = 15_000;
let cache = { key: "", at: 0, value: null };

function backupDir() {
  return path.join(os.tmpdir(), "onyx-backups");
}

async function fileInfo(file) {
  try {
    const st = await fs.stat(file);
    return { exists: true, bytes: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return { exists: false, bytes: 0, mtimeMs: 0 };
  }
}

async function backupInfo(dir) {
  const out = {
    count: 0,
    latestAt: null,
    latestName: null,
    dbCopies: 0,
    latestDbAt: null,
  };
  let names = [];
  try {
    names = await fs.readdir(dir);
  } catch {
    return out;
  }
  const jsonRows = [];
  for (const name of names) {
    if (/^backup-.*\.json$/.test(name)) {
      const info = await fileInfo(path.join(dir, name));
      if (info.exists) jsonRows.push({ name, ...info });
    } else if (/^database-.*\.db$/.test(name)) {
      const info = await fileInfo(path.join(dir, name));
      if (info.exists) {
        out.dbCopies += 1;
        if (!out.latestDbAt || info.mtimeMs > out.latestDbAt) out.latestDbAt = info.mtimeMs;
      }
    }
  }
  out.count = jsonRows.length;
  jsonRows.sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (jsonRows[0]) {
    out.latestAt = jsonRows[0].mtimeMs;
    out.latestName = jsonRows[0].name;
  }
  return out;
}

function credsState(db) {
  try {
    const row = db
      .prepare("SELECT value FROM AuthState WHERE key = ? LIMIT 1")
      .get("creds.json");
    if (!row?.value) return "missing";
    try {
      JSON.parse(row.value);
      return "present";
    } catch {
      return "unreadable";
    }
  } catch {
    return "unknown";
  }
}

function quickCheck(db) {
  try {
    const rows = db.prepare("PRAGMA quick_check").all();
    const messages = rows
      .map((row) => String(Object.values(row)[0] ?? ""))
      .filter(Boolean);
    const ok = messages.length === 1 && messages[0].toLowerCase() === "ok";
    return {
      integrity: ok || messages.length === 0 ? "ok" : "corrupt",
      messages: messages.slice(0, 5),
    };
  } catch (err) {
    return {
      integrity: "corrupt",
      messages: [String(err?.code || err?.message || "check failed").slice(0, 120)],
    };
  }
}

export async function getDbIntegrity({ dbPath = config.SQLITE_PATH, backupPath } = {}) {
  const target = dbPath || "";
  const dir = backupPath || backupDir();
  const key = target + "|" + dir;
  const now = Date.now();
  if (cache.value && cache.key === key && now - cache.at < CACHE_MS) return cache.value;

  const dbFile = await fileInfo(target);
  const walFile = await fileInfo(target + "-wal");
  const shmFile = await fileInfo(target + "-shm");
  const backups = await backupInfo(dir);
  const result = {
    state: "missing",
    integrity: "unavailable",
    messages: [],
    creds: "unknown",
    exists: dbFile.exists,
    sizeBytes: dbFile.bytes,
    walBytes: walFile.bytes,
    shmBytes: shmFile.bytes,
    backups,
    checkedAt: now,
  };

  if (!dbFile.exists) {
    result.messages = ["database file not found"];
  } else {
    let db = null;
    try {
      const { default: Database } = await import("better-sqlite3");
      db = new Database(target, { readonly: true, fileMustExist: true });
      result.creds = credsState(db);
      const check = quickCheck(db);
      result.integrity = check.integrity;
      result.messages = check.messages;
      result.state = check.integrity === "ok" ? "ok" : "corrupt";
    } catch (err) {
      result.state = "unreadable";
      result.integrity = "unavailable";
      result.creds = "unknown";
      result.messages = [String(err?.code || err?.message || "open failed").slice(0, 120)];
    } finally {
      try {
        db?.close();
      } catch {}
    }
  }

  cache = { key, at: now, value: result };
  return result;
}

export function resetDbIntegrityCache() {
  cache = { key: "", at: 0, value: null };
}
