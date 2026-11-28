import test from "node:test";
import assert from "node:assert/strict";

process.env.OWNER_NUMBER = "";
process.env.CREATOR_NUMBERS = "";
process.env.SUDO = "";
process.env.BOT_PREFIX = "#";
process.env.COMMAND_COOLDOWN_MS = "5000";

const { attachBotKv } = await import("../src/database/botKv.js");
attachBotKv({
  async get() { return null; },
  async set() { return true; },
  async del() { return true; },
});

const {
  checkCommandCooldown,
  resetCommandCooldowns,
  getCommandCooldownStatus,
} = await import("../src/utils/commandCooldown.js");
const { messageHandler } = await import("../src/messages/handler.js");
await import("../src/plugins/ping.js");

test("first command passes, later commands are throttled per user", () => {
  resetCommandCooldowns();
  assert.deepEqual(checkCommandCooldown("111222333"), { ok: true, wait: 0, notify: false });
  const blocked = checkCommandCooldown("111222333");
  assert.equal(blocked.ok, false);
  assert.equal(blocked.wait, 5);
  assert.equal(blocked.notify, true);
  assert.equal(checkCommandCooldown("111222333").notify, false);
  assert.equal(checkCommandCooldown("999888777").ok, true);
  assert.ok(getCommandCooldownStatus("111222333").active);
});

test("cooldown expires after the configured window", async () => {
  process.env.COMMAND_COOLDOWN_MS = "20";
  resetCommandCooldowns();
  assert.equal(checkCommandCooldown("444555666").ok, true);
  assert.equal(checkCommandCooldown("444555666").ok, false);
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.equal(checkCommandCooldown("444555666").ok, true);
  process.env.COMMAND_COOLDOWN_MS = "5000";
});

test("handler notifies once and skips a throttled command", async () => {
  resetCommandCooldowns();
  const sent = [];
  const conn = {
    async sendMessage(_jid, payload) {
      sent.push(payload);
      return { key: { id: `sent-${sent.length}` } };
    },
    async sendPresenceUpdate() {},
    version: [2, 3000, 1234567890],
  };
  const makeMessage = (id) => ({
    body: "#ping",
    key: { fromMe: false, id },
    sender: "123456789@s.whatsapp.net",
    from: "123456789@s.whatsapp.net",
    isGroup: false,
    message: { contextInfo: {} },
    quoted: null,
    pushName: "Tester",
  });

  await messageHandler({ message: makeMessage("first"), conn });
  await messageHandler({ message: makeMessage("second"), conn });
  await messageHandler({ message: makeMessage("third"), conn });

  const texts = sent.map((item) => String(item.text || item.caption || ""));
  assert.equal(texts.filter((text) => text.includes("Pong!")).length, 1);
  assert.equal(texts.filter((text) => text.includes("Please wait")).length, 1);
});
