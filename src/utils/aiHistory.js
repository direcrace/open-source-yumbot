

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { kvGet, kvSet, kvDel, withKvLock } from "../database/botKv.js";

const HIST_PREFIX = "aihist:";
const HIST_LIMIT = 20;
export const AI_HISTORY_MAX_CHARS = 2000;
const SYSTEM_KEY = "ai_system_prompt";
const CHATBOT_KEY = "chatbot_enabled";
const USERS_KEY = "chatbot_users";
const AI_MSG_KEY = "ai:message_ids";
const AI_MSG_LIMIT = 500;
const DEFAULT_SYSTEM_PROMPT_FILE = fileURLToPath(
  new URL("../assets/onyxsys.txt", import.meta.url)
);
const FALLBACK_SYSTEM_PROMPT = "You are a helpful WhatsApp bot assistant. Be concise.";

let defaultSystemPromptPromise;

export function loadDefaultSystemPrompt() {
  if (!defaultSystemPromptPromise) {
    defaultSystemPromptPromise = readFile(DEFAULT_SYSTEM_PROMPT_FILE, "utf8")
      .then((text) => text.trim() || FALLBACK_SYSTEM_PROMPT)
      .catch(() => {
        defaultSystemPromptPromise = null;
        return FALLBACK_SYSTEM_PROMPT;
      });
  }
  return defaultSystemPromptPromise;
}

export async function rememberAiMessage(id) {
  if (!id) return;
  await withKvLock(AI_MSG_KEY, async () => {
    const raw = await kvGet(AI_MSG_KEY);
    const ids = Array.isArray(raw) ? raw.map(String) : [];
    ids.push(String(id));
    while (ids.length > AI_MSG_LIMIT) ids.shift();
    await kvSet(AI_MSG_KEY, ids);
  });
}

export async function isAiMessage(id) {
  if (!id) return false;
  const raw = await kvGet(AI_MSG_KEY);
  const ids = Array.isArray(raw) ? raw.map(String) : [];
  return ids.includes(String(id));
}

export async function getHistory(sender) {
  return (await getFullHistory(sender)).slice(-HIST_LIMIT);
}

export function fitHistoryToBudget(history, maxChars = AI_HISTORY_MAX_CHARS) {
  const requested = Number(maxChars);
  const limit = Number.isFinite(requested) && requested > 0
    ? Math.floor(requested)
    : AI_HISTORY_MAX_CHARS;
  const kept = [];
  let used = 0;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const msg = history[i];
    const len = typeof msg?.content === "string" ? msg.content.length : 0;
    if (used + len > limit) continue;
    used += len;
    kept.unshift(msg);
  }
  return kept;
}

export async function getHistoryForPrompt(sender, maxChars) {
  return fitHistoryToBudget(await getHistory(sender), maxChars);
}

export async function getFullHistory(sender) {
  const raw = await kvGet(`${HIST_PREFIX}${sender}`);
  return Array.isArray(raw) ? raw : [];
}

export async function addMessage(sender, msg) {
  const storeKey = `${HIST_PREFIX}${sender}`;
  await withKvLock(storeKey, async () => {
    const hist = await getHistory(sender);
    hist.push(msg);
    if (hist.length > HIST_LIMIT) hist.splice(0, hist.length - HIST_LIMIT);
    await kvSet(storeKey, hist);
  });
}

export async function clearHistory(sender) {
  await kvSet(`${HIST_PREFIX}${sender}`, []);
}

export async function getSystemPrompt() {
  const p = await kvGet(SYSTEM_KEY);
  if (typeof p === "string" && p.trim()) return p;
  return await loadDefaultSystemPrompt();
}

export async function setSystemPrompt(text) {
  await kvSet(SYSTEM_KEY, text);
}

export async function resetSystemPrompt() {
  await kvDel(SYSTEM_KEY);
  return await loadDefaultSystemPrompt();
}

export async function isChatbotEnabled() {
  const v = await kvGet(CHATBOT_KEY);
  return v === true;
}

export async function toggleChatbot(on) {
  await kvSet(CHATBOT_KEY, !!on);
  return !!on;
}

export async function isUserAllowed(sender) {
  const users = await listAllowedUsers();
  if (!users.length) return true;
  const norm = String(sender).replace(/@.*/, "").replace(/:\d+$/, "").replace(/\D/g, "");
  return users.some((u) => u === norm);
}

export async function addUser(number) {
  const n = String(number).replace(/\D/g, "");
  if (!n) return;
  await withKvLock(USERS_KEY, async () => {
    const list = await listAllowedUsers();
    if (!list.includes(n)) list.push(n);
    await kvSet(USERS_KEY, list);
  });
}

export async function removeUser(number) {
  const n = String(number).replace(/\D/g, "");
  await withKvLock(USERS_KEY, async () => {
    const list = (await listAllowedUsers()).filter((u) => u !== n);
    await kvSet(USERS_KEY, list);
  });
}

export async function listAllowedUsers() {
  const raw = await kvGet(USERS_KEY);
  return Array.isArray(raw) ? raw.filter(Boolean) : [];
}
