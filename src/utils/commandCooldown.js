const DEFAULT_COOLDOWN_MS = 5_000;
const MAX_STATES = 2_000;

const states = new Map();

function cooldownMs() {
  const raw = Number.parseInt(process.env.COMMAND_COOLDOWN_MS ?? String(DEFAULT_COOLDOWN_MS), 10);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_COOLDOWN_MS;
}

export function resetCommandCooldowns() {
  states.clear();
}

export function getCommandCooldownStatus(number) {
  const state = states.get(String(number || ""));
  if (!state) return { active: false, remainingMs: 0 };
  const remainingMs = Math.max(0, state.until - Date.now());
  return { active: remainingMs > 0, remainingMs };
}

export function getCommandCooldownMetrics() {
  const now = Date.now();
  let active = 0;
  for (const state of states.values()) {
    if (state.until > now) active += 1;
  }
  return { active, tracked: states.size, windowMs: cooldownMs() };
}

export function checkCommandCooldown(number) {
  const key = String(number || "");
  if (!key) return { ok: true, wait: 0, notify: false };

  const now = Date.now();
  if (states.size > MAX_STATES) {
    for (const [stateKey, state] of states) {
      if (state.until <= now) states.delete(stateKey);
    }
  }

  const state = states.get(key);
  const remainingMs = state ? Math.max(0, state.until - now) : 0;
  if (remainingMs <= 0) {
    states.set(key, { until: now + cooldownMs(), notified: false });
    return { ok: true, wait: 0, notify: false };
  }

  const notify = !state.notified;
  if (notify) state.notified = true;
  return { ok: false, wait: Math.ceil(remainingMs / 1_000), notify };
}
