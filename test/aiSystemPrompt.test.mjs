import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

process.env.OWNER_NUMBER = "";
process.env.CREATOR_NUMBERS = "";
process.env.SUDO = "";
process.env.BOT_PREFIX = "#";

const store = new Map();
const { attachBotKv } = await import("../src/database/botKv.js");
attachBotKv({
  async get(key) { return store.has(key) ? store.get(key) : null; },
  async set(key, value) { store.set(key, value); return true; },
  async del(key) { return store.delete(key); },
});

const {
  getSystemPrompt,
  setSystemPrompt,
  resetSystemPrompt,
  loadDefaultSystemPrompt,
  addMessage,
  getFullHistory,
} = await import("../src/utils/aiHistory.js");
const { messageHandler } = await import("../src/messages/handler.js");
const { resetCommandCooldowns } = await import("../src/utils/commandCooldown.js");
await import("../src/plugins/ai.js");

test("bundled Onyx system prompt is the default", async () => {
  const file = await fs.readFile(
    new URL("../src/assets/onyxsys.txt", import.meta.url),
    "utf8"
  );
  const loaded = await loadDefaultSystemPrompt();
  assert.match(loaded, /You are Yumbot/);
  assert.match(loaded, /Onyx is direct, chaotic/);
  assert.equal(loaded, file.trim());
  store.delete("ai_system_prompt");
  assert.equal(await getSystemPrompt(), loaded);
});

test("custom prompt wins and reset restores the bundled default", async () => {
  await setSystemPrompt("#custom");
  assert.equal(await getSystemPrompt(), "#custom");
  const restored = await resetSystemPrompt();
  assert.equal(restored, await loadDefaultSystemPrompt());
  assert.equal(await getSystemPrompt(), restored);
});

test("concurrent AI history writes keep both turns", async () => {
  store.delete("aihist:locktest");
  await Promise.all([
    addMessage("locktest", { role: "user", content: "one" }),
    addMessage("locktest", { role: "user", content: "two" }),
  ]);
  const hist = await getFullHistory("locktest");
  assert.deepEqual(hist.map((m) => m.content).sort(), ["one", "two"]);
});

test("#aiprompt show/default/reset commands respond", async () => {
  const sent = [];
  const conn = {
    async sendMessage(_jid, payload) {
      sent.push(String(payload.text || payload.caption || ""));
      return { key: { id: `sent-${sent.length}` } };
    },
    async sendPresenceUpdate() {},
    version: [2, 3000, 1234567890],
  };
  const makeMessage = (body) => ({
    body,
    key: { fromMe: true, id: `${body}-${sent.length}` },
    sender: "123456789@s.whatsapp.net",
    from: "123456789@s.whatsapp.net",
    isGroup: false,
    message: { contextInfo: {} },
    quoted: null,
    pushName: "Tester",
  });

  resetCommandCooldowns();
  await messageHandler({ message: makeMessage("#aiprompt show"), conn });
  resetCommandCooldowns();
  await messageHandler({ message: makeMessage("#aiprompt default"), conn });
  resetCommandCooldowns();
  await messageHandler({ message: makeMessage("#aiprompt reset"), conn });

  assert.ok(sent.some((text) => text.includes("System prompt:")));
  assert.ok(sent.some((text) => text.includes("Default system prompt:")));
  assert.ok(sent.some((text) => text.includes("zurückgesetzt") || text.includes("reset")));
});
