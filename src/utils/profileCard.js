import path from "node:path";
import sharp from "sharp";
import { kvGet, kvSet } from "../database/botKv.js";
import { normalizeNumber } from "./access.js";
import { userJid } from "./groupRequests.js";
import { queryAudit } from "../enterprise/audit.js";
import { isBotBanned } from "./globalBan.js";

const WATERMARK_KEY = "profile:watermark";

export const WATERMARK_VARIANTS = {
  1: "watermark2.png",
  2: "onyxwatermark.png",
};

export async function getWatermarkChoice(number) {
  const n = normalizeNumber(number);
  if (!n) return "1";
  const map = await kvGet(WATERMARK_KEY);
  const value = map && typeof map === "object" && !Array.isArray(map) ? map[n] : null;
  if (value === "off") return "off";
  return value === "1" || value === "2" ? value : "1";
}

export async function setWatermarkChoice(number, choice) {
  const n = normalizeNumber(number);
  if (!n) throw new Error("Invalid number");
  const value = String(choice || "").toLowerCase();
  if (value !== "off" && !WATERMARK_VARIANTS[value]) {
    throw new Error("Invalid watermark choice");
  }
  const map = await kvGet(WATERMARK_KEY);
  const next = map && typeof map === "object" && !Array.isArray(map) ? { ...map } : {};
  next[n] = value;
  await kvSet(WATERMARK_KEY, next);
  return value;
}

export async function buildProfileImage(conn, number, choice = "1") {
  if (!WATERMARK_VARIANTS[choice]) return null;
  const jid = userJid(number);
  if (!conn?.profilePictureUrl) return null;

  let url;
  try {
    url = await conn.profilePictureUrl(jid, "image", 10_000);
  } catch {
    return null;
  }
  if (!url) return null;

  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  } catch {
    return null;
  }
  if (!res.ok) return null;

  let bytes;
  try {
    bytes = Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
  if (!bytes.length) return null;

  const base = global.__basedir || process.cwd();
  const file = path.join(base, "src", "assets", "watermarks", WATERMARK_VARIANTS[choice]);
  try {
    const meta = await sharp(bytes).metadata();
    const width = Math.min(640, meta.width || 640);
    const avatar = await sharp(bytes)
      .resize({ width, withoutEnlargement: true })
      .png()
      .toBuffer();
    const markWidth = Math.max(48, Math.round(width * 0.3));
    const watermark = await sharp(file)
      .resize({ width: markWidth, withoutEnlargement: true })
      .png()
      .toBuffer();
    return await sharp(avatar)
      .composite([{ input: watermark, gravity: "southeast" }])
      .png()
      .toBuffer();
  } catch {
    return null;
  }
}

export async function getModerationSummary(number) {
  const n = normalizeNumber(number);
  if (!n) return { count: 0, last: "-" };
  let entries = [];
  try {
    entries = await queryAudit({ limit: 100 });
  } catch {
    return { count: 0, last: "-" };
  }
  const punitive = /warn|kick|ban|mute|mod|punish/i;
  const cleared = /unwarn|unban|unmute/i;
  const hits = entries.filter((entry) => {
    if (normalizeNumber(entry?.target) !== n) return false;
    const action = String(entry?.action || "");
    return punitive.test(action) && !cleared.test(action);
  });
  return { count: hits.length, last: hits[0]?.action || "-" };
}

export async function isBlacklisted(number) {
  try {
    return await isBotBanned(number);
  } catch {
    return false;
  }
}
