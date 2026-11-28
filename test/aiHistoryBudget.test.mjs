import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { attachBotKv } from "../src/database/botKv.js";

const store = new Map();
attachBotKv({
  async get(key) {
    return store.get(key) ?? null;
  },
  async set(key, value) {
    store.set(key, value);
    return true;
  },
  async del(key) {
    return store.delete(key);
  },
});

const {
  AI_HISTORY_MAX_CHARS,
  fitHistoryToBudget,
  getHistory,
  getHistoryForPrompt,
  getFullHistory,
  addMessage,
} = await import("../src/utils/aiHistory.js");

test("history budget keeps the newest messages in order", () => {
  const history = [
    { role: "user", content: "old" },
    { role: "assistant", content: "x".repeat(1500) },
    { role: "user", content: "y".repeat(500) },
  ];
  assert.equal(AI_HISTORY_MAX_CHARS, 2000);
  assert.deepEqual(fitHistoryToBudget(history, 2000), history.slice(1));
});

test("messages larger than the budget are skipped, invalid budgets use the default", () => {
  const oversize = [{ role: "user", content: "z".repeat(3000) }];
  assert.deepEqual(fitHistoryToBudget(oversize, 2000), []);
  const small = [{ role: "user", content: "ok" }];
  assert.deepEqual(fitHistoryToBudget(small, 0), small);
  assert.deepEqual(fitHistoryToBudget(small, Number.NaN), small);
});

test("prompt history is budgeted while stored history stays complete", async () => {
  const sender = "1111111111@s.whatsapp.net";
  await addMessage(sender, { role: "user", content: "o".repeat(2500) });
  await addMessage(sender, { role: "assistant", content: "n".repeat(1500) });
  assert.equal((await getFullHistory(sender)).length, 2);
  assert.equal((await getHistory(sender)).length, 2);
  const promptHistory = await getHistoryForPrompt(sender);
  assert.equal(promptHistory.length, 1);
  assert.equal(promptHistory[0].content.length, 1500);
  assert.ok(promptHistory.reduce((sum, msg) => sum + msg.content.length, 0) <= 2000);
});

test("both AI prompt paths use the budgeted history", async () => {
  const src = await readFile(new URL("../src/plugins/ai.js", import.meta.url), "utf8");
  assert.equal((src.match(/getHistoryForPrompt\(/g) || []).length, 2);
  assert.doesNotMatch(src, /\bgetHistory\(/);
});
