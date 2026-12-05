import fs from "fs/promises";
import { kvGet, kvSet } from "../database/botKv.js";
import { getConnectionHealth } from "../socket/connectionHealth.js";
import { detectSupervisor, restartService } from "./platform.js";
import { isWatchEnabled, loadWatchSwitch } from "./watchSwitch.js";

const RESTART_KEY = "conn:recovery:restarts";

const CFG = {
  enabled: (process.env.CONN_RECOVER || "").trim() !== "off",
  checkMs: Math.max(5000, Number(process.env.CONN_RECOVER_CHECK_MS) || 30_000),
  downAfterSec: Math.max(30, Number(process.env.CONN_RECOVER_AFTER_SEC) || 180),
  maxReconnects: Math.max(1, Number(process.env.CONN_RECOVER_MAX) || 3),
  reconnectWindowMs: Math.max(60_000, Number(process.env.CONN_RECOVER_WINDOW_MS) || 30 * 60_000),
  restartEnabled: (process.env.CONN_RECOVER_RESTART || "").trim() !== "off",
  maxRestarts: Math.max(1, Number(process.env.CONN_RECOVER_MAX_RESTARTS) || 3),
  restartWindowMs: Math.max(60_000, Number(process.env.CONN_RECOVER_RESTART_WINDOW_MS) || 6 * 60 * 60_000),
  minDiskMb: Math.max(0, Number(process.env.CONN_RECOVER_MIN_DISK_MB) || 300),
  notifyCooldownMs: Math.max(60_000, Number(process.env.CONN_RECOVER_NOTIFY_MS) || 10 * 60_000),
};

let timer = null;
let running = false;
let bootAt = Date.now();
let attempts = [];
let restarts = [];
let lastAction = "none";
let lastActionAt = 0;
let lastDetail = "idle";
let lastNotifyAt = 0;
let busy = false;

function reliableSupervisor() {
  const supervisor = detectSupervisor();
  if (supervisor === "pm2" || supervisor === "docker" || supervisor === "systemd") return true;
  if (supervisor === "panel") {
    return !!(
      process.env.PTERODACTYL_API_URL &&
      process.env.PTERODACTYL_API_KEY &&
      process.env.PTERODACTYL_SERVER_ID
    );
  }
  return false;
}

export function decideRecovery({
  phase,
  downSec = 0,
  now = Date.now(),
  attempts: attemptList = [],
  restarts: restartList = [],
  cfg = {},
} = {}) {
  const downAfterSec = cfg.downAfterSec ?? 180;
  const maxReconnects = cfg.maxReconnects ?? 3;
  const reconnectWindowMs = cfg.reconnectWindowMs ?? 30 * 60_000;
  const restartEnabled = cfg.restartEnabled !== false;
  const supervisor = cfg.supervisor ?? "none";
  const maxRestarts = cfg.maxRestarts ?? 3;
  const restartWindowMs = cfg.restartWindowMs ?? 6 * 60 * 60_000;

  if (phase === "connected") return { action: "none", reason: "connected" };
  if (phase === "logged_out") return { action: "none", reason: "paired_session_lost" };
  if (phase === "pairing") return { action: "none", reason: "pairing_required" };
  if (downSec < downAfterSec) return { action: "wait", reason: "below_threshold", downSec };

  const recentAttempts = attemptList.filter((t) => now - Number(t) < reconnectWindowMs);
  if (recentAttempts.length < maxReconnects) {
    return {
      action: "reconnect",
      reason: "socket_down",
      downSec,
      attempts: recentAttempts.length,
    };
  }

  if (!restartEnabled || !supervisor || supervisor === "none") {
    return {
      action: "none",
      reason: "manual_restart_required",
      downSec,
      attempts: recentAttempts.length,
    };
  }

  const recentRestarts = restartList.filter((t) => now - Number(t) < restartWindowMs);
  if (recentRestarts.length >= maxRestarts) {
    return {
      action: "none",
      reason: "restart_budget_exhausted",
      downSec,
      attempts: recentAttempts.length,
    };
  }

  return {
    action: "restart",
    reason: "reconnect_exhausted",
    downSec,
    attempts: recentAttempts.length,
  };
}

async function notify(level, message, detail) {
  try {
    const { systemLog } = await import("../utils/logGroup.js");
    await systemLog(level, message, detail);
  } catch {}
}

async function freeDiskMb() {
  try {
    const base = global.__basedir || process.cwd();
    const stats = await fs.statfs(base);
    return Math.floor((stats.bavail * stats.bsize) / 1024 / 1024);
  } catch {
    return null;
  }
}

async function readRestarts() {
  try {
    const raw = await kvGet(RESTART_KEY);
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (Array.isArray(parsed)) {
      const cutoff = Date.now() - CFG.restartWindowMs;
      restarts = parsed
        .map(Number)
        .filter((t) => Number.isFinite(t) && t > cutoff);
    }
  } catch {}
}

async function appendRestart(now) {
  restarts.push(now);
  restarts = restarts.filter((t) => now - t < CFG.restartWindowMs);
  try {
    await kvSet(RESTART_KEY, JSON.stringify(restarts));
  } catch {}
}

async function execute(decision, phase) {
  const now = Date.now();
  lastAction = decision.action;
  lastActionAt = now;
  lastDetail = decision.reason;

  if (decision.action === "reconnect") {
    attempts.push(now);
    attempts = attempts.filter((t) => now - t < CFG.reconnectWindowMs);
    await notify(
      "warn",
      `Main WhatsApp socket down ${decision.downSec}s - reconnecting in place (${attempts.length}/${CFG.maxReconnects})`,
      `phase ${phase || "?"}`
    );
    try {
      const { reconnectMain } = await import("../socket/connection.js");
      await reconnectMain();
    } catch (err) {
      await notify("error", "In-place reconnect failed", err?.message || err);
    }
    return;
  }

  if (decision.action === "restart") {
    const free = await freeDiskMb();
    if (free != null && free < CFG.minDiskMb) {
      lastAction = "restart_skipped_disk";
      lastDetail = "disk_below_minimum";
      await notify(
        "error",
        `Auto-restart skipped: only ${free} MB disk free (min ${CFG.minDiskMb} MB)`,
        "free disk space before the bot can be restarted safely"
      );
      return;
    }
    await appendRestart(now);
    attempts = [];
    await notify(
      "error",
      `Main WhatsApp still down after ${CFG.maxReconnects} in-place reconnects - restarting via supervisor`,
      `downtime ${decision.downSec}s - ${detectSupervisor()}`
    );
    try {
      await restartService({ delayMs: 0 });
    } catch (err) {
      await notify("error", "Supervisor restart failed", err?.message || err);
    }
    return;
  }

  if (decision.reason === "manual_restart_required" || decision.reason === "restart_budget_exhausted") {
    if (now - lastNotifyAt >= CFG.notifyCooldownMs) {
      lastNotifyAt = now;
      lastAction = "none";
      lastActionAt = now;
      await notify(
        "error",
        `Main WhatsApp socket down ${decision.downSec}s - no automatic recovery left`,
        decision.reason
      );
    }
  }
}

async function tick() {
  if (!running || busy) return;
  if (!CFG.enabled || !isWatchEnabled()) return;
  busy = true;
  try {
    const health = getConnectionHealth();
    if (health.phase === "connected") {
      attempts = [];
      lastDetail = "connected";
      return;
    }
    const since = health.disconnectedAt || bootAt;
    const downSec = Math.max(0, Math.floor((Date.now() - since) / 1000));
    const decision = decideRecovery({
      phase: health.phase,
      downSec,
      now: Date.now(),
      attempts,
      restarts,
      cfg: {
        downAfterSec: CFG.downAfterSec,
        maxReconnects: CFG.maxReconnects,
        reconnectWindowMs: CFG.reconnectWindowMs,
        restartEnabled: CFG.restartEnabled && reliableSupervisor(),
        supervisor: detectSupervisor(),
        maxRestarts: CFG.maxRestarts,
        restartWindowMs: CFG.restartWindowMs,
      },
    });
    if (decision.action === "wait" || decision.action === "none") {
      lastDetail = decision.reason;
      if (
        decision.reason === "manual_restart_required" ||
        decision.reason === "restart_budget_exhausted"
      ) {
        await execute(decision, health.phase);
      }
      return;
    }
    await execute(decision, health.phase);
  } finally {
    busy = false;
  }
}

export function getRecoveryStatus() {
  return {
    enabled: CFG.enabled && isWatchEnabled(),
    running,
    supervisor: detectSupervisor(),
    restartEnabled: CFG.restartEnabled && reliableSupervisor(),
    downAfterSec: CFG.downAfterSec,
    maxReconnects: CFG.maxReconnects,
    reconnectWindowMs: CFG.reconnectWindowMs,
    maxRestarts: CFG.maxRestarts,
    minDiskMb: CFG.minDiskMb,
    attempts: attempts.length,
    restarts: restarts.length,
    lastAction,
    lastActionAt: lastActionAt || null,
    lastDetail,
  };
}

export async function startConnectionRecovery() {
  if (running) return;
  if (!CFG.enabled) {
    console.log("[recovery] connection watchdog disabled (CONN_RECOVER=off).");
    return;
  }
  await loadWatchSwitch().catch(() => {});
  if (!isWatchEnabled()) {
    console.log("[recovery] connection watchdog disabled (watch switch off).");
    return;
  }
  await readRestarts();
  bootAt = Date.now() - Math.floor(process.uptime() * 1000);
  running = true;
  timer = setInterval(tick, CFG.checkMs);
  timer.unref?.();
  console.log(
    `[recovery] connection watchdog armed (down >${CFG.downAfterSec}s, ${CFG.maxReconnects} in-place reconnects, restart ${CFG.restartEnabled && reliableSupervisor() ? "on" : "off"}).`
  );
}

export function stopConnectionRecovery() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  running = false;
  console.log("[recovery] connection watchdog stopped.");
}
