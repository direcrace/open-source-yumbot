import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

process.env.OWNER_NUMBER = "";
process.env.CREATOR_NUMBERS = "";
process.env.SUDO = "";
process.env.BOT_PREFIX = "#";
process.env.AUDIT_LOG_DIR = path.join(os.tmpdir(), "yum-profilecard-logs");
global.__basedir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const store = new Map();
store.set("audit_log", [
  { ts: 1, action: "auto.kick", actor: "9", target: "123456789", meta: {} },
  { ts: 2, action: "cmd.unwarn", actor: "9", target: "123456789", meta: {} },
  { ts: 3, action: "cmd.warn", actor: "9", target: "123456789@s.whatsapp.net", meta: {} },
  { ts: 4, action: "cmd.ban", actor: "9", target: "999", meta: {} },
]);
store.set("botbans", [{ number: "123456789", reason: "test", date: "" }]);
store.set("rbac_roles", { "123456789": "mod" });

const { attachBotKv } = await import("../src/database/botKv.js");
attachBotKv({
  async get(key) { return store.get(key) ?? null; },
  async set(key, value) { store.set(key, value); return true; },
  async del(key) { store.delete(key); return true; },
  async keys() { return [...store.keys()]; },
});

const {
  getWatermarkChoice,
  setWatermarkChoice,
  buildProfileImage,
  getModerationSummary,
  isBlacklisted,
} = await import("../src/utils/profileCard.js");
const { findCommand } = await import("../src/plugins.js");
await import("../src/plugins/ops.js");
await import("../src/plugins/community.js");

test("watermark defaults to variant 1 and validates choices", async () => {
  assert.equal(await getWatermarkChoice("777888999"), "1");
  assert.equal(await setWatermarkChoice("777888999", "2"), "2");
  assert.equal(await getWatermarkChoice("777888999"), "2");
  await assert.rejects(() => setWatermarkChoice("777888999", "3"), /Invalid watermark choice/);
  assert.equal(await setWatermarkChoice("777888999", "off"), "off");
  assert.equal(await getWatermarkChoice("777888999"), "off");
});

test("moderation summary counts punitive actions and skips cleared ones", async () => {
  assert.deepEqual(await getModerationSummary("123456789"), { count: 2, last: "cmd.warn" });
  assert.deepEqual(await getModerationSummary("000000000"), { count: 0, last: "-" });
});

test("blacklist status comes from bot bans", async () => {
  assert.equal(await isBlacklisted("123456789"), true);
  assert.equal(await isBlacklisted("000000000"), false);
});

test("profile image composites the selected watermark", async () => {
  const originalFetch = globalThis.fetch;
  const avatar = await sharp({
    create: { width: 300, height: 300, channels: 3, background: "steelblue" },
  }).png().toBuffer();
  globalThis.fetch = async () =>
    new Response(avatar, { status: 200, headers: { "content-type": "image/png" } });
  const conn = { profilePictureUrl: async () => "https://example.test/avatar.png" };
  try {
    const image = await buildProfileImage(conn, "123456789", "1");
    assert.ok(Buffer.isBuffer(image));
    const meta = await sharp(image).metadata();
    assert.equal(meta.width, 300);
    assert.equal(meta.height, 300);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("watermark command stores the per-user choice", async () => {
  const cmd = findCommand("#watermark");
  assert.ok(cmd, "#watermark should be registered");
  const sent = [];
  const conn = {
    sendMessage: async (_jid, payload) => {
      sent.push(payload);
      return { key: { id: "sent" } };
    },
  };
  const message = {
    body: "#watermark 2",
    key: { fromMe: false, id: "wm1" },
    sender: "777888999@s.whatsapp.net",
    from: "777888999@s.whatsapp.net",
    isGroup: false,
    message: { contextInfo: {} },
    quoted: null,
    pushName: "Tester",
  };
  await cmd.function(message, conn);
  assert.equal(await getWatermarkChoice("777888999"), "2");
  assert.match(String(sent[0].text || sent[0].caption), /watermark/i);
});

test("whoami shows the enhanced profile fields", async () => {
  const cmd = findCommand("#whoami");
  assert.ok(cmd, "#whoami should be registered");
  const sent = [];
  const conn = {
    sendMessage: async (_jid, payload) => {
      sent.push(payload);
      return { key: { id: "sent" } };
    },
  };
  const message = {
    body: "#whoami",
    key: { fromMe: false, id: "wa1" },
    sender: "123456789@s.whatsapp.net",
    from: "123456789@s.whatsapp.net",
    isGroup: false,
    message: { contextInfo: {} },
    quoted: null,
    pushName: "Nero",
  };
  await cmd.function(message, conn);
  const text = String(sent[0].text || sent[0].caption || "");
  assert.match(text, /RBAC role: mod/);
  assert.match(text, /RBAC = role-based access control/);
  assert.match(text, /Open tickets: 0/);
  assert.match(text, /Mod actions: 2 .* cmd\.warn/);
  assert.match(text, /Blacklisted: yes/);
});

test("whois shows the enhanced fields for the caller", async () => {
  const cmd = findCommand("#whois");
  assert.ok(cmd, "#whois should be registered");
  const sent = [];
  const conn = {
    sendMessage: async (_jid, payload) => {
      sent.push(payload);
      return { key: { id: "sent" } };
    },
  };
  const message = {
    body: "#whois",
    key: { fromMe: false, id: "wi1" },
    sender: "123456789@s.whatsapp.net",
    from: "123456789@s.whatsapp.net",
    isGroup: false,
    message: { contextInfo: {} },
    quoted: null,
    pushName: "Nero",
  };
  await cmd.function(message, conn);
  const text = String(sent[0].text || sent[0].caption || "");
  assert.match(text, /RBAC role: mod/);
  assert.match(text, /RBAC = role-based access control/);
  assert.match(text, /Open tickets: 0/);
  assert.match(text, /Mod actions: 2 .* cmd\.warn/);
  assert.match(text, /Blacklisted: yes/);
});
