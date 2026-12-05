import { kvGet, kvSet, kvDel } from "../database/botKv.js";

const AUTH_LOST_KEY = "conn:auth_lost";

const state = {
  phase: "starting",
  connectedAt: null,
  disconnectedAt: null,
  reconnectingSince: null,
  lastStatusCode: null,
  lastReason: null,
  reconnectAttempts: 0,
  totalOpens: 0,
  lastEventAt: Date.now(),
  authLost: null,
};

function mark() {
  state.lastEventAt = Date.now();
}

export function resetConnectionHealth() {
  state.phase = "starting";
  state.connectedAt = null;
  state.disconnectedAt = null;
  state.reconnectingSince = null;
  state.lastStatusCode = null;
  state.lastReason = null;
  state.reconnectAttempts = 0;
  state.totalOpens = 0;
  state.lastEventAt = Date.now();
  state.authLost = null;
}

export function noteConnecting() {
  if (state.phase !== "connected") state.phase = "connecting";
  mark();
}

export function notePairingRequired() {
  state.phase = "pairing";
  mark();
}

export function noteOpen() {
  state.phase = "connected";
  state.connectedAt = Date.now();
  state.reconnectingSince = null;
  state.reconnectAttempts = 0;
  state.totalOpens += 1;
  state.authLost = null;
  mark();
  kvDel(AUTH_LOST_KEY).catch(() => {});
}

export function noteClose({ statusCode = null, reason = null, loggedOut = false } = {}) {
  state.disconnectedAt = Date.now();
  state.lastStatusCode = statusCode;
  state.lastReason = reason || null;
  if (loggedOut) {
    state.phase = "logged_out";
    state.reconnectingSince = null;
    state.reconnectAttempts = 0;
    state.authLost = {
      at: state.disconnectedAt,
      statusCode: statusCode ?? null,
      reason: state.lastReason,
    };
    kvSet(AUTH_LOST_KEY, JSON.stringify(state.authLost)).catch(() => {});
  } else {
    state.phase = "reconnecting";
    state.reconnectAttempts += 1;
    if (!state.reconnectingSince) state.reconnectingSince = state.disconnectedAt;
  }
  mark();
  return state.reconnectAttempts;
}

export async function loadAuthLost() {
  try {
    const raw = await kvGet(AUTH_LOST_KEY);
    if (!raw) return null;
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== "object") return null;
    state.authLost = parsed;
    state.phase = "logged_out";
    if (parsed.at) state.disconnectedAt = Number(parsed.at) || state.disconnectedAt;
    if (parsed.statusCode != null) state.lastStatusCode = parsed.statusCode;
    if (parsed.reason) state.lastReason = parsed.reason;
    mark();
    return state.authLost;
  } catch {
    return null;
  }
}

export function getConnectionHealth() {
  const now = Date.now();
  return {
    phase: state.phase,
    connected: state.phase === "connected",
    connectedAt: state.connectedAt,
    disconnectedAt: state.disconnectedAt,
    reconnectingSince: state.reconnectingSince,
    lastStatusCode: state.lastStatusCode,
    lastReason: state.lastReason,
    reconnectAttempts: state.reconnectAttempts,
    totalOpens: state.totalOpens,
    lastEventAt: state.lastEventAt,
    authLost: state.authLost,
    upSec:
      state.phase === "connected" && state.connectedAt
        ? Math.floor((now - state.connectedAt) / 1000)
        : 0,
    downSec:
      state.phase !== "connected" && state.disconnectedAt
        ? Math.floor((now - state.disconnectedAt) / 1000)
        : 0,
  };
}
