import test from "node:test";
import assert from "node:assert/strict";

process.env.OWNER_NUMBER = "";
process.env.CREATOR_NUMBERS = "";
process.env.SUDO = "";
process.env.BOT_PREFIX = "#";

const store = new Map();
const { attachBotKv } = await import("../src/database/botKv.js");
attachBotKv({
  async get(key) { return store.has(key) ? store.get(key) : null; },
  async set(key, value) { store.set(key, value); return true; },
  async del(key) { return store.delete(key); },
});

const { RANKS, RANK_LEVELS, ASSIGNABLE_RANKS, RANK_LABELS, setRank } = await import("../src/utils/ranks.js");
const {
  addStrike,
  getStrikes,
  clearStrikes,
  setTeamNote,
  getTeamNote,
  clearTeamNote,
  startBanVote,
  castBanVote,
  getBanVote,
  voteTally,
  isBanVotePassed,
  closeBanVote,
  MIN_YES_VOTES,
} = await import("../src/utils/teamModeration.js");

test("supporter rank sits between user and mod and is assignable", () => {
  assert.ok(RANKS.includes("supporter"));
  assert.ok(ASSIGNABLE_RANKS.includes("supporter"));
  assert.equal(RANK_LABELS.supporter, "Supporter");
  assert.ok(RANK_LEVELS.user < RANK_LEVELS.supporter);
  assert.ok(RANK_LEVELS.supporter < RANK_LEVELS.mod);
});

test("supporter rank persists via setRank", async () => {
  await setRank("111222333", "supporter");
  const { getRank } = await import("../src/utils/ranks.js");
  assert.equal(await getRank("111222333"), "supporter");
  await setRank("111222333", "user");
});

test("strikes are added, listed and cleared", async () => {
  assert.equal(await addStrike("444555666", "spam", "mod1"), 1);
  assert.equal(await addStrike("444555666", "insults", "mod2"), 2);
  const strikes = await getStrikes("444555666");
  assert.equal(strikes.length, 2);
  assert.equal(strikes[0].reason, "spam");
  assert.equal(await clearStrikes("444555666"), true);
  assert.equal((await getStrikes("444555666")).length, 0);
  assert.equal(await clearStrikes("444555666"), false);
});

test("team notes are stored and cleared", async () => {
  assert.equal(await setTeamNote("777888999", "watch this one", "team1"), true);
  assert.equal((await getTeamNote("777888999")).text, "watch this one");
  assert.equal(await clearTeamNote("777888999"), true);
  assert.equal(await getTeamNote("777888999"), null);
});

test("starting a ban vote keeps an existing open ballot", async () => {
  await startBanVote("555666777", "first", "team1");
  await castBanVote("555666777", "team2", "yes");
  assert.equal(await startBanVote("555666777", "second", "team3"), null);
  const vote = await getBanVote("555666777");
  assert.equal(vote.reason, "first");
  assert.equal((await voteTally("555666777")).yes, 1);
  await closeBanVote("555666777", "rejected");
});

test("ban vote needs two yes votes and a majority", async () => {
  await startBanVote("123123123", "raiding", "team1");
  await castBanVote("123123123", "team1", "yes");
  let tally = await voteTally("123123123");
  assert.equal(tally.yes, 1);
  assert.equal(await isBanVotePassed("123123123"), false);

  await castBanVote("123123123", "team2", "yes");
  assert.equal(await isBanVotePassed("123123123"), true);
  assert.equal(MIN_YES_VOTES, 2);

  await castBanVote("123123123", "team3", "no");
  assert.equal(await isBanVotePassed("123123123"), true);
  await castBanVote("123123123", "team4", "no");
  assert.equal(await isBanVotePassed("123123123"), false);
  await closeBanVote("123123123", "rejected");
  assert.equal(await getBanVote("123123123"), null);
});
