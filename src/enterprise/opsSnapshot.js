import fs from "fs/promises";
import path from "path";
import os from "os";
import config from "../../config.js";
import { inspectBotKv } from "../database/kvMaintenance.js";
import { getDbIntegrity } from "../database/dbIntegrity.js";
import { getCommunityMetrics } from "../utils/communityMetrics.js";
import { legalVersions } from "../utils/consent.js";
import { listTickets, getTicketSlaMinutes } from "../utils/supportTickets.js";
import { listBanVotes, voteTally } from "../utils/teamModeration.js";
import { mediaCacheStats } from "./mediaCache.js";

const CACHE_MS = 15_000;
let cache = null;
let cachedAt = 0;
let loading = null;

async function probe(fn, fallback) {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

function maskNumber(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return digits ? `••${digits.slice(-4)}` : "—";
}

function maskJid(value) {
  const raw = String(value || "");
  if (!raw) return "—";
  const at = raw.indexOf("@");
  const local = at >= 0 ? raw.slice(0, at) : raw;
  const domain = at >= 0 ? raw.slice(at + 1).split(".")[0] : "chat";
  return `${maskNumber(local)}@${domain}`;
}

async function backupRows() {
  const dir = path.join(os.tmpdir(), "onyx-backups");
  try {
    const names = (await fs.readdir(dir)).filter((n) => /^backup-.*\.json$/.test(n));
    const rows = await Promise.all(
      names.map(async (name) => {
        try {
          const st = await fs.stat(path.join(dir, name));
          return { name, bytes: st.size, ts: st.mtimeMs };
        } catch {
          return null;
        }
      })
    );
    return rows.filter(Boolean).sort((a, b) => b.ts - a.ts).slice(0, 5);
  } catch {
    return [];
  }
}

async function storageOverview(snapshot) {
  const backend = snapshot?.backend || "unknown";
  const remote = Array.isArray(snapshot?.rows) ? snapshot.rows.length : 0;
  const local = Array.isArray(snapshot?.localRows) ? snapshot.localRows.length : 0;
  const media = mediaCacheStats();
  const warnMb = Number(process.env.SYSTEM_WATCH_DISK_WARN_MB);
  const panicMb = Number(process.env.SYSTEM_WATCH_DISK_PANIC_MB);
  return {
    backend,
    remoteKeys: backend === "sqlite" ? 0 : remote,
    localKeys: backend === "sqlite" ? remote : local,
    mediaFiles: media.count,
    mediaBytes: media.bytes,
    mediaCapBytes: media.totalCap,
    backups: await backupRows(),
    db: await getDbIntegrity(),
    diskWarnMb: Number.isFinite(warnMb) && warnMb > 0 ? warnMb : null,
    diskPanicMb: Number.isFinite(panicMb) && panicMb > 0 ? panicMb : null,
  };
}

async function inboxOverview({ kvRows, community, versions }) {
  const now = Date.now();
  const tickets = await listTickets({ status: null, limit: 300 });
  const slaMinutes = await getTicketSlaMinutes();
  const byStatus = { open: 0, answered: 0, closed: 0 };
  const ticketRows = [];
  for (const ticket of tickets) {
    const status = ["open", "answered", "closed"].includes(ticket.status) ? ticket.status : "open";
    byStatus[status] += 1;
    if (status !== "closed") {
      ticketRows.push({
        kind: ticket.source === "report" ? "report" : "ticket",
        id: String(ticket.id || "—"),
        category: String(ticket.category || "general").slice(0, 48),
        status,
        ts: Number(ticket.ts) || 0,
      });
    }
  }
  const slaBreached = slaMinutes > 0
    ? tickets.filter(
        (t) =>
          t.status === "open" &&
          !t.slaNotifiedAt &&
          Number.isFinite(t.ts) &&
          now - t.ts >= slaMinutes * 60_000
      ).length
    : 0;

  const votes = await listBanVotes();
  const voteRows = [];
  for (const vote of votes) {
    const tally = await voteTally(vote.number);
    voteRows.push({
      kind: "banvote",
      id: maskNumber(vote.number),
      yes: tally?.yes ?? 0,
      no: tally?.no ?? 0,
      ts: Number(vote.ts) || 0,
    });
  }

  const approvalRows = [];
  for (const row of kvRows || []) {
    const key = String(row?.key || "");
    if (!key.startsWith("groupact:open:")) continue;
    let value = row?.value;
    if (typeof value === "string") {
      try { value = JSON.parse(value); } catch { continue; }
    }
    if (!value || typeof value !== "object") continue;
    if (value.expiresAt && Number(value.expiresAt) <= now) continue;
    approvalRows.push({
      kind: value.type === "demote" ? "#dm" : "#pr",
      id: maskNumber(value.number),
      group: maskJid(value.groupJid),
      ts: Number(value.createdAt) || 0,
    });
  }

  return {
    approvalsPending: community.pending?.selfRoles ?? 0,
    joinRequests: community.pending?.joinRequests ?? 0,
    setupTokens: community.pending?.setupTokens ?? 0,
    tickets: { ...byStatus, slaBreached, slaMinutes },
    banVotesOpen: votes.length,
    kvAvailable: community.kvAvailable,
    approvalRows: approvalRows.slice(0, 20),
    ticketRows: ticketRows.slice(0, 20),
    voteRows: voteRows.slice(0, 20),
    versions,
  };
}

export async function getOpsSnapshot({ force = false } = {}) {
  const now = Date.now();
  if (!force && cache && now - cachedAt < CACHE_MS) return cache;
  if (loading) return await loading;
  loading = (async () => {
    const snapshot = await probe(() => inspectBotKv(config), null);
    const kvRows = snapshot
      ? [...(snapshot.rows || []), ...(snapshot.localRows || [])]
      : null;
    const versions = legalVersions();
    const community = await probe(
      () => getCommunityMetrics({ kvRows, versions, now }),
      { pending: {}, kvAvailable: kvRows !== null }
    );
    const [storage, inbox] = await Promise.all([
      probe(() => storageOverview(snapshot), { backend: "unavailable" }),
      probe(
        () => inboxOverview({ kvRows, community, versions }),
        { tickets: {}, kvAvailable: community.kvAvailable }
      ),
    ]);
    cache = {
      generated_at: Date.now(),
      storage,
      consent: {
        termsHash: versions.terms,
        privacyHash: versions.privacy,
        registered: community.registered ?? 0,
        staleRegistrations: community.staleRegistrations ?? 0,
        consents: community.consents ?? 0,
        staleConsents: community.staleConsents ?? 0,
        pending: community.pending || {},
        kvAvailable: community.kvAvailable ?? false,
      },
      inbox,
    };
    cachedAt = cache.generated_at;
    return cache;
  })();
  try {
    return await loading;
  } finally {
    loading = null;
  }
}

export function invalidateOpsSnapshot() {
  cache = null;
  cachedAt = 0;
}
