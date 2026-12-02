import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

const app = await fs.readFile(
  new URL("../src/enterprise/dashboard/app.js", import.meta.url),
  "utf8"
);
const css = await fs.readFile(
  new URL("../src/enterprise/dashboard/styles.css", import.meta.url),
  "utf8"
);

test("remote pane exposes a whatsapp-style chat surface", () => {
  for (const token of [
    'class="wa"',
    'id="waChatList"',
    'id="waThread"',
    'id="rcChatFilter"',
    'id="rcChatSel"',
    'id="rcMsgBody"',
    'id="rcMsgVia"',
    'id="rcMsgHint"',
    'data-rc="pickchat"',
    'data-rc="sendchat"',
    "wa-msg--out",
    "wa-msg--in",
    "wa-bubble",
    "function waChats()",
    "function waThreadHtml()",
    "function renderWaThread()",
    "async function sendRcMessage()",
  ]) {
    assert.ok(app.includes(token), `missing ${token}`);
  }
  for (const cls of ["wa-side", "wa-chat-list", "wa-thread", "wa-bubble", "wa-compose"]) {
    assert.match(css, new RegExp(`\\.${cls}\\b`), `missing CSS .${cls}`);
  }
  assert.match(css, /\.wa-msg--out\b/);
  assert.match(css, /\.wa-msg--in\b/);
  assert.match(css, /@media \(max-width: 820px\)[\s\S]*\.wa \{ grid-template-columns: 1fr;/);
  assert.match(css, /@media \(max-width: 600px\)[\s\S]*\.wa-thread \{ max-height: none;/);
});

test("remote send keeps the real action and respects the mini selector", () => {
  assert.match(app, /doAction\("send\.chat", \{ to, text, mini: entry\.via, via: entry\.via \}\)/);
  assert.match(app, /e\.key === "Enter" && !e\.shiftKey/);
  assert.match(app, /to\.endsWith\("@g\.us"\) \|\| to\.endsWith\("@broadcast"\)/);
  assert.match(app, /OUTBOX\.push\(entry\)/);
  assert.match(app, /entry\.state = j\?\.ok \? "sent" : "error"/);
  assert.match(app, /id="rcChatSel" class="sr-only"/);
});
