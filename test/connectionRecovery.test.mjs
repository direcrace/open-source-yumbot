import test from "node:test";
import assert from "node:assert/strict";
import { decideRecovery } from "../src/system/connectionRecovery.js";

const now = 1_000_000_000_000;
const base = {
  downAfterSec: 180,
  maxReconnects: 3,
  reconnectWindowMs: 30 * 60_000,
  restartEnabled: true,
  supervisor: "pm2",
  maxRestarts: 3,
  restartWindowMs: 6 * 60 * 60_000,
};

const run = (input, cfg = base) => decideRecovery({ now, cfg, ...input });

test("connected and pairing states never trigger recovery", () => {
  assert.equal(run({ phase: "connected", downSec: 9999 }).action, "none");
  assert.equal(run({ phase: "pairing", downSec: 9999 }).action, "none");
  assert.equal(run({ phase: "logged_out", downSec: 9999 }).reason, "paired_session_lost");
});

test("short outages wait for the threshold", () => {
  const d = run({ phase: "reconnecting", downSec: 120 });
  assert.equal(d.action, "wait");
  assert.equal(d.reason, "below_threshold");
});

test("a sustained outage reconnects in place before restarting", () => {
  const d = run({ phase: "reconnecting", downSec: 200 });
  assert.equal(d.action, "reconnect");
  assert.equal(d.attempts, 0);
});

test("exhausted reconnects restart through a reliable supervisor", () => {
  const d = run({
    phase: "reconnecting",
    downSec: 900,
    attempts: [now - 1000, now - 2000, now - 3000],
  });
  assert.equal(d.action, "restart");
  assert.equal(d.reason, "reconnect_exhausted");
});

test("without a supervisor the bot asks for a manual restart", () => {
  const d = run(
    {
      phase: "reconnecting",
      downSec: 900,
      attempts: [now - 1000, now - 2000, now - 3000],
    },
    { ...base, supervisor: "none" }
  );
  assert.equal(d.action, "none");
  assert.equal(d.reason, "manual_restart_required");
});

test("disabled auto restart never escalates", () => {
  const d = run(
    {
      phase: "reconnecting",
      downSec: 900,
      attempts: [now - 1000, now - 2000, now - 3000],
    },
    { ...base, restartEnabled: false }
  );
  assert.equal(d.action, "none");
  assert.equal(d.reason, "manual_restart_required");
});

test("the restart budget stops crash loops", () => {
  const d = run({
    phase: "reconnecting",
    downSec: 3600,
    attempts: [now - 1000, now - 2000, now - 3000],
    restarts: [now - 10_000, now - 20_000, now - 30_000],
  });
  assert.equal(d.action, "none");
  assert.equal(d.reason, "restart_budget_exhausted");
});

test("old reconnect attempts fall out of the window", () => {
  const d = run({
    phase: "reconnecting",
    downSec: 900,
    attempts: [now - 60 * 60_000, now - 60 * 60_000, now - 60 * 60_000],
  });
  assert.equal(d.action, "reconnect");
  assert.equal(d.attempts, 0);
});
