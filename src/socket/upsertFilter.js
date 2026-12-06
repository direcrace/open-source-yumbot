const OFFLINE_MAX_AGE_MS = 60 * 60 * 1000;

function timestampMs(value) {
  if (value == null) return 0;
  if (typeof value === "number") return value * 1000;
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed * 1000 : 0;
  }
  if (typeof value.toNumber === "function") return value.toNumber() * 1000;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed * 1000 : 0;
}

export function shouldProcessUpsert(event, now = Date.now()) {
  if (!event || event.requestId) return false;

  const type = event.type;
  if (type && type !== "notify" && type !== "append") return false;

  const msg = event.messages?.[0];
  if (!msg?.message) return false;
  if (msg.key?.remoteJid === "status@broadcast") return false;

  if (type === "append") {
    if (msg.key?.fromMe) return false;
    const ts = timestampMs(msg.messageTimestamp);
    if (ts > 0 && now - ts > OFFLINE_MAX_AGE_MS) return false;
  }

  return true;
}
