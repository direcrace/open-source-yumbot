import { kvGet, kvSet, withKvLock } from "../database/botKv.js";
import { normalizeNumber } from "./access.js";

const STRIKES_KEY = "team:strikes";
const NOTES_KEY = "team:notes";
const BANVOTES_KEY = "team:banvotes";
const STRIKE_LIMIT = 20;
const VOTE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MIN_YES_VOTES = 2;

function key(number) {
  return normalizeNumber(number) || String(number || "");
}

async function loadMap(storeKey) {
  const raw = await kvGet(storeKey);
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

export async function addStrike(number, reason, by) {
  const n = key(number);
  if (!n) return null;
  return await withKvLock(STRIKES_KEY, async () => {
    const map = await loadMap(STRIKES_KEY);
    const list = Array.isArray(map[n]) ? map[n] : [];
    const entry = { reason: String(reason || "No reason").slice(0, 300), by: String(by || ""), ts: Date.now() };
    list.push(entry);
    while (list.length > STRIKE_LIMIT) list.shift();
    map[n] = list;
    await kvSet(STRIKES_KEY, map);
    return list.length;
  });
}

export async function getStrikes(number) {
  const n = key(number);
  if (!n) return [];
  const map = await loadMap(STRIKES_KEY);
  return Array.isArray(map[n]) ? map[n] : [];
}

export async function clearStrikes(number) {
  const n = key(number);
  if (!n) return false;
  return await withKvLock(STRIKES_KEY, async () => {
    const map = await loadMap(STRIKES_KEY);
    if (!Object.hasOwn(map, n)) return false;
    delete map[n];
    await kvSet(STRIKES_KEY, map);
    return true;
  });
}

export async function setTeamNote(number, text, by) {
  const n = key(number);
  if (!n || !String(text || "").trim()) return false;
  return await withKvLock(NOTES_KEY, async () => {
    const map = await loadMap(NOTES_KEY);
    map[n] = { text: String(text).trim().slice(0, 600), by: String(by || ""), ts: Date.now() };
    await kvSet(NOTES_KEY, map);
    return true;
  });
}

export async function getTeamNote(number) {
  const n = key(number);
  if (!n) return null;
  const map = await loadMap(NOTES_KEY);
  const note = map[n];
  return note && typeof note === "object" ? note : null;
}

export async function clearTeamNote(number) {
  const n = key(number);
  if (!n) return false;
  return await withKvLock(NOTES_KEY, async () => {
    const map = await loadMap(NOTES_KEY);
    if (!Object.hasOwn(map, n)) return false;
    delete map[n];
    await kvSet(NOTES_KEY, map);
    return true;
  });
}

function validVote(vote) {
  return vote && typeof vote === "object" && vote.votes && typeof vote.votes === "object";
}

export async function getBanVote(number) {
  const n = key(number);
  if (!n) return null;
  const map = await loadMap(BANVOTES_KEY);
  const vote = map[n];
  if (!validVote(vote)) return null;
  if (Date.now() - (vote.ts || 0) > VOTE_TTL_MS || vote.status !== "open") return null;
  return { number: n, ...vote };
}

export async function listBanVotes() {
  const map = await loadMap(BANVOTES_KEY);
  const out = [];
  for (const n of Object.keys(map)) {
    const vote = await getBanVote(n);
    if (vote) out.push(vote);
  }
  return out;
}

export async function startBanVote(number, reason, by) {
  const n = key(number);
  if (!n) return null;
  return await withKvLock(BANVOTES_KEY, async () => {
    if (await getBanVote(n)) return null;
    const vote = {
      reason: String(reason || "No reason").slice(0, 300),
      by: String(by || ""),
      ts: Date.now(),
      status: "open",
      votes: {},
    };
    const map = await loadMap(BANVOTES_KEY);
    map[n] = vote;
    await kvSet(BANVOTES_KEY, map);
    return { number: n, ...vote };
  });
}

export async function castBanVote(number, voter, choice) {
  const n = key(number);
  return await withKvLock(BANVOTES_KEY, async () => {
    const map = await loadMap(BANVOTES_KEY);
    const vote = map[n];
    if (!validVote(vote)) return null;
    if (Date.now() - (vote.ts || 0) > VOTE_TTL_MS || vote.status !== "open") return null;
    const v = key(voter);
    if (!v) return null;
    vote.votes[v] = choice === "no" ? "no" : "yes";
    await kvSet(BANVOTES_KEY, map);
    return { number: n, ...vote };
  });
}

export async function voteTally(number) {
  const vote = await getBanVote(number);
  if (!vote) return null;
  const values = Object.values(vote.votes || {});
  return {
    yes: values.filter((v) => v === "yes").length,
    no: values.filter((v) => v === "no").length,
    total: values.length,
  };
}

export async function closeBanVote(number, status) {
  const n = key(number);
  return await withKvLock(BANVOTES_KEY, async () => {
    const map = await loadMap(BANVOTES_KEY);
    const vote = map[n];
    if (!validVote(vote) || vote.status !== "open") return false;
    vote.status = status === "passed" ? "passed" : "rejected";
    vote.closedAt = Date.now();
    await kvSet(BANVOTES_KEY, map);
    return true;
  });
}

export async function isBanVotePassed(number) {
  const tally = await voteTally(number);
  if (!tally) return false;
  return tally.yes >= MIN_YES_VOTES && tally.yes > tally.no;
}

export { MIN_YES_VOTES, VOTE_TTL_MS };
