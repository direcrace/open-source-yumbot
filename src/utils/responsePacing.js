import { AsyncLocalStorage } from "node:async_hooks";

const KEY = "response_pace";

const DEFAULTS = {
  enabled: true,
  indicatorMs: 900,
  minDelayMs: 600,
  maxDelayMs: 1000,
  skipCommands: [
    "menu",
    "help",
    "ping",
    "status",
    "uptime",
    "version",
    "whoami",
    "session",
    "sessions",
  ],
  skipPrivileged: false,
  groups: true,
  dms: true,
  replaceAck: false,
};

const storage = new AsyncLocalStorage();
const autotypingTimers = new Map();
let cache = null;
let shown = 0;
let skipped = 0;
let delayTotalMs = 0;

export function scheduleAutotypingPause(jid, sendPause, ms = 2_000) {
  cancelAutotypingPause(jid);
  const timer = setTimeout(async () => {
    autotypingTimers.delete(jid);
    try {
      await sendPause();
    } catch {
    }
  }, ms);
  timer.unref?.();
  autotypingTimers.set(jid, timer);
}

export function cancelAutotypingPause(jid) {
  const timer = autotypingTimers.get(jid);
  if (timer) {
    clearTimeout(timer);
    autotypingTimers.delete(jid);
    return true;
  }
  return false;
}

function typingRefreshMs() {
  const n = Number.parseInt(
    process.env.RESPONSE_PACE_TYPING_REFRESH_MS ?? "10000",
    10
  );
  return Number.isFinite(n) && n > 0 ? n : 10_000;
}

// One typing indicator per response. It stays composing for the entire
// command (including slow network work) and is paused exactly once at the end.
export function startTyping(conn, jid) {
  let cleared = false;
  let chain = Promise.resolve();

  const send = (state) => {
    chain = chain
      .then(async () => {
        if (cleared && state === "composing") return;
        try {
          await conn?.sendPresenceUpdate?.(state, jid);
        } catch {
        }
      })
      .catch(() => {});
    return chain;
  };

  void send("composing");
  const timer = setInterval(() => {
    void send("composing");
  }, typingRefreshMs());
  timer.unref?.();

  return {
    async stop() {
      if (cleared) return;
      cleared = true;
      clearInterval(timer);
      await chain;
      await send("paused");
    },
  };
}

function int(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function bool(value, fallback) {
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  return fallback;
}

function normalize(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const skipCommands = Array.isArray(src.skipCommands)
    ? src.skipCommands
        .filter((v) => typeof v === "string")
        .map((v) => v.toLowerCase().trim())
        .filter(Boolean)
    : DEFAULTS.skipCommands;
  const minDelayMs = int(src.minDelayMs, 0, 10_000, DEFAULTS.minDelayMs);
  const maxDelayMs = int(src.maxDelayMs, minDelayMs, 10_000, DEFAULTS.maxDelayMs);
  const indicatorMs = int(src.indicatorMs, minDelayMs, maxDelayMs, DEFAULTS.indicatorMs);
  return {
    enabled: bool(src.enabled, DEFAULTS.enabled),
    indicatorMs,
    minDelayMs,
    maxDelayMs,
    delayMs: indicatorMs,
    skipCommands,
    skipPrivileged: bool(src.skipPrivileged, DEFAULTS.skipPrivileged),
    groups: bool(src.groups, DEFAULTS.groups),
    dms: bool(src.dms, DEFAULTS.dms),
    replaceAck: bool(src.replaceAck, DEFAULTS.replaceAck),
  };
}

async function loadConfig() {
  if (cache) return cache;
  let raw = null;
  try {
    const { kvGet } = await import("../database/botKv.js");
    raw = await kvGet(KEY);
  } catch {
    raw = null;
  }
  cache = normalize(raw);
  return cache;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function bump(name, value) {
  try {
    const { recordMetric } = await import("../enterprise/metrics.js");
    recordMetric(name, value);
  } catch {
   
  }
}

function isEligible(config, { message, name, privileged }) {
  const command = String(name || "").toLowerCase();
  return (
    config.enabled &&
    !config.skipCommands.includes(command) &&
    !(config.skipPrivileged && privileged) &&
    (message?.isGroup ? config.groups : config.dms)
  );
}

export function invalidateResponsePaceConfig() {
  cache = null;
}

export function isPacingActive() {
  return Boolean(storage.getStore());
}

export function getResponsePacingStatus() {
  return {
    shown,
    skipped,
    avgDelayMs: shown ? Math.round(delayTotalMs / shown) : 0,
    active: isPacingActive(),
  };
}

async function runPaced(conn, jid, config, fn) {
  return await storage.run(Object.create(null), async () => {
    cancelAutotypingPause(jid);
    const typing = startTyping(conn, jid);
    shown += 1;

    try {
      await sleep(config.delayMs);
      delayTotalMs += config.delayMs;
      return await fn();
    } finally {
      await typing.stop();
      bump("response_pace_shown", 1).catch(() => {});
      bump("response_pace_delay_ms", config.delayMs).catch(() => {});
    }
  });
}

export async function isResponsePacingEligible(params) {
  return isEligible(await loadConfig(), params);
}

export async function prepareResponsePacing({ message, name, privileged }) {
  const config = await loadConfig();

  if (!isEligible(config, { message, name, privileged })) {
    skipped += 1;
    return {
      replaceAck: false,
      run: async (_conn, fn) => await fn(),
    };
  }

  return {
    replaceAck: config.replaceAck === true,
    run: async (conn, fn) => await runPaced(conn, message?.from, config, fn),
  };
}
