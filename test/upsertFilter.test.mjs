import test from "node:test";
import assert from "node:assert/strict";
import { shouldProcessUpsert } from "../src/socket/upsertFilter.js";

const NOW = 1_700_000_000_000;
const nowSec = Math.floor(NOW / 1000);

function dmEvent(overrides = {}) {
  return {
    type: "notify",
    messages: [
      {
        key: { remoteJid: "491700000000@s.whatsapp.net", fromMe: false, id: "ABC" },
        message: { conversation: "#ping" },
        messageTimestamp: nowSec,
      },
    ],
    ...overrides,
  };
}

test("live notify DM is processed", () => {
  assert.equal(shouldProcessUpsert(dmEvent(), NOW), true);
});

test("fresh offline append DM is processed", () => {
  const event = dmEvent({ type: "append" });
  assert.equal(shouldProcessUpsert(event, NOW), true);
});

test("stale offline append DM is ignored", () => {
  const event = dmEvent({ type: "append" });
  event.messages[0].messageTimestamp = nowSec - 7200;
  assert.equal(shouldProcessUpsert(event, NOW), false);
});

test("own append message is ignored", () => {
  const event = dmEvent({ type: "append" });
  event.messages[0].key.fromMe = true;
  assert.equal(shouldProcessUpsert(event, NOW), false);
});

test("status broadcast is ignored", () => {
  const event = dmEvent();
  event.messages[0].key.remoteJid = "status@broadcast";
  assert.equal(shouldProcessUpsert(event, NOW), false);
});

test("placeholder resend with requestId is ignored", () => {
  assert.equal(shouldProcessUpsert(dmEvent({ requestId: "REQ" }), NOW), false);
});

test("unrelated upsert types are ignored", () => {
  assert.equal(shouldProcessUpsert(dmEvent({ type: "history" }), NOW), false);
});

test("events without a message body are ignored", () => {
  const event = dmEvent();
  delete event.messages[0].message;
  assert.equal(shouldProcessUpsert(event, NOW), false);
});

test("a Long-like timestamp is understood", () => {
  const event = dmEvent({ type: "append" });
  event.messages[0].messageTimestamp = { toNumber: () => nowSec };
  assert.equal(shouldProcessUpsert(event, NOW), true);
});

test("missing type is still processed", () => {
  assert.equal(shouldProcessUpsert(dmEvent({ type: undefined }), NOW), true);
});
