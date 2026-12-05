import test from "node:test";
import assert from "node:assert/strict";
import {
  resetConnectionHealth,
  noteConnecting,
  notePairingRequired,
  noteOpen,
  noteClose,
  getConnectionHealth,
} from "../src/socket/connectionHealth.js";

test("connection health moves through connecting and connected", () => {
  resetConnectionHealth();
  noteConnecting();
  assert.equal(getConnectionHealth().phase, "connecting");
  noteOpen();
  const up = getConnectionHealth();
  assert.equal(up.phase, "connected");
  assert.equal(up.connected, true);
  assert.equal(up.totalOpens, 1);
});

test("reconnects are counted with the close status code", () => {
  resetConnectionHealth();
  noteOpen();
  noteClose({ statusCode: 428, reason: "connection closed" });
  const first = getConnectionHealth();
  assert.equal(first.phase, "reconnecting");
  assert.equal(first.connected, false);
  assert.equal(first.reconnectAttempts, 1);
  assert.equal(first.lastStatusCode, 428);
  assert.ok(first.downSec >= 0);

  noteClose({ statusCode: 428, reason: "connection closed" });
  assert.equal(getConnectionHealth().reconnectAttempts, 2);
});

test("logged out is a distinct terminal state with persisted auth info", () => {
  resetConnectionHealth();
  noteOpen();
  noteClose({ statusCode: 401, reason: "logged out", loggedOut: true });
  const down = getConnectionHealth();
  assert.equal(down.phase, "logged_out");
  assert.equal(down.connected, false);
  assert.equal(down.reconnectAttempts, 0);
  assert.equal(down.authLost.statusCode, 401);
  assert.ok(down.authLost.at > 0);
});

test("a reconnect clears the logged out marker", () => {
  resetConnectionHealth();
  noteOpen();
  noteClose({ statusCode: 401, loggedOut: true });
  assert.equal(getConnectionHealth().phase, "logged_out");
  noteOpen();
  const up = getConnectionHealth();
  assert.equal(up.phase, "connected");
  assert.equal(up.authLost, null);
});

test("pairing is visible before a linked session exists", () => {
  resetConnectionHealth();
  notePairingRequired();
  assert.equal(getConnectionHealth().phase, "pairing");
  assert.equal(getConnectionHealth().connected, false);
});
