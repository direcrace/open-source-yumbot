import test from "node:test";
import assert from "node:assert/strict";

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

const { checkCommandAccess } = await import("../src/utils/access.js");
const { setRank } = await import("../src/utils/ranks.js");

const message = {
  sender: "1111111111@s.whatsapp.net",
  key: { remoteJid: "120363099999999999@g.us" },
  isGroup: true,
};
const teamCommand = { patternName: "teamstatus", type: "team", fromMe: false };

test("team-typed commands are hidden from normal users and supporters", async () => {
  assert.deepEqual(await checkCommandAccess(message, teamCommand), {
    allowed: false,
    silent: true,
    reason: "TEAM_ONLY",
  });
  await setRank("1111111111", "supporter");
  assert.equal((await checkCommandAccess(message, teamCommand)).allowed, false);
  await setRank("1111111111", "user");
});

test("team rank and above can use team-typed commands", async () => {
  await setRank("1111111111", "team");
  assert.equal((await checkCommandAccess(message, teamCommand)).allowed, true);
  await setRank("1111111111", "user");
});
