import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {
  checkCommandCooldown,
  getCommandCooldownMetrics,
  resetCommandCooldowns,
} from "../src/utils/commandCooldown.js";

const read = (p) => fs.readFile(new URL(p, import.meta.url), "utf8");
const html = await read("../src/enterprise/dashboard/index.html");
const app = await read("../src/enterprise/dashboard/app.js");
const adminHttp = await read("../src/enterprise/adminHttp.js");
const opsSnapshot = await read("../src/enterprise/opsSnapshot.js");
const devConsole = await read("../src/enterprise/devConsole.js");
const ai = await read("../src/plugins/ai.js");

const panels = [
  ["health", "hlBody"],
  ["storage", "soBody"],
  ["consent", "coBody"],
  ["inbox", "inBody"],
];

test("dashboard exposes the four read-only ops panels", () => {
  for (const [name, bodyId] of panels) {
    assert.match(html, new RegExp(`data-nav="${name}"`));
    assert.match(html, new RegExp(`id="sec-${name}"`));
    assert.match(html, new RegExp(`id="${bodyId}"`));
    assert.match(app, new RegExp(`\\$\\("#${bodyId}"\\)`));
    assert.match(app, new RegExp(`active === "${name}"`));
  }
  assert.match(html, /Read-only — act in chat/);
  assert.match(app, /Read-only\. Approve in the group/);
});

test("log level filter keeps the existing text filter intact", () => {
  assert.match(html, /id="lgLevel"/);
  assert.match(html, /id="lgFilter"/);
  assert.match(app, /const logLevels = new Set\(\)/);
  assert.match(app, /function logBucket\(e\)/);
  assert.match(app, /function syncLogLevels\(\)/);
  assert.match(app, /logLevel && logBucket\(e\) !== logLevel/);
  assert.match(app, /#lgLevel"\)\.addEventListener\("change"/);
  assert.match(app, /back\.data\.forEach\(logLine\);\s*if \(tss\.length\) logSince/);
});

test("ops endpoint is authenticated, indexed and proxyable", () => {
  assert.match(adminHttp, /path === "\/api\/ops"/);
  assert.match(adminHttp, /getOpsSnapshot\(\)/);
  assert.match(adminHttp, /"dashboard", "stats", "bans", "help", "status", "fleet", "ops"/);
  assert.match(adminHttp, /"GET \/api\/ops"/);
});

test("ops snapshot returns masked rows and no message bodies", () => {
  for (const token of [
    "function maskNumber",
    "function maskJid",
    "maskNumber(value.number)",
    "maskJid(value.groupJid)",
    "mediaCacheStats()",
    "backupRows()",
  ]) {
    assert.ok(opsSnapshot.includes(token), `missing ${token}`);
  }
  assert.ok(!opsSnapshot.includes("ticket.body"));
  assert.ok(!opsSnapshot.includes("vote.reason"));
  assert.ok(!opsSnapshot.includes("value.code"));
  assert.ok(!opsSnapshot.includes("value.token"));
});

test("runtime health data is wired into the dashboard snapshot", () => {
  assert.match(devConsole, /out\.pacing = getResponsePacingStatus\(\)/);
  assert.match(devConsole, /out\.cooldown = getCommandCooldownMetrics\(\)/);
  for (const name of [
    "ai_calls",
    "ai_calls_ok",
    "ai_chat_error",
    "ai_chatbot_error",
  ]) {
    assert.match(ai, new RegExp(`recordMetric\\("${name}"`));
  }
  assert.match(ai, /function aiErrorMetric\(error\)/);
  assert.match(ai, /"ai_error_413"/);
  assert.match(ai, /recordMetric\(aiErrorMetric\(error\) \|\| "ai_error_lmstudio"/);
  assert.match(ai, /recordMetric\(aiErrorMetric\(error\) \|\| "ai_error_groq"/);
});

test("cooldown aggregate reports active and tracked users", () => {
  resetCommandCooldowns();
  try {
    const empty = getCommandCooldownMetrics();
    assert.equal(empty.active, 0);
    assert.equal(empty.tracked, 0);
    assert.ok(empty.windowMs > 0);

    checkCommandCooldown("1234567890");
    const one = getCommandCooldownMetrics();
    assert.equal(one.active, 1);
    assert.equal(one.tracked, 1);
  } finally {
    resetCommandCooldowns();
  }
});
