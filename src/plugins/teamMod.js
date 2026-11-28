import { command } from "../plugins.js";
import { reply, replyOk, replyFail, getCommandArgs, tr } from "../utils/message.js";
import { BOT_INFO } from "../config/constants.js";
import { isRankedAtLeast, normalizeNumber } from "../utils/access.js";
import { getRegistration } from "../utils/registration.js";
import { resolveTargetUser } from "../utils/group.js";
import { botBanUser } from "../utils/globalBan.js";
import { auditMessage, queryAudit } from "../enterprise/audit.js";
import { systemLog } from "../utils/logGroup.js";
import {
  addStrike,
  getStrikes,
  clearStrikes,
  setTeamNote,
  getTeamNote,
  clearTeamNote,
  startBanVote,
  castBanVote,
  getBanVote,
  listBanVotes,
  voteTally,
  closeBanVote,
  isBanVotePassed,
  MIN_YES_VOTES,
} from "../utils/teamModeration.js";

async function displayName(number) {
  const reg = await getRegistration(number);
  return reg?.name || number;
}

function targetFrom(message, args) {
  const mentioned = resolveTargetUser(message);
  if (mentioned) return normalizeNumber(mentioned) || mentioned;
  const parts = String(args || "").trim().split(/\s+/);
  return normalizeNumber(parts[0]) || null;
}

async function requireRank(message, conn, rank) {
  if (await isRankedAtLeast(message, conn, rank)) return true;
  await replyFail(
    conn,
    message,
    await tr(`*${rank}* rank or higher only.`, `Nur Rang *${rank}* oder höher.`)
  );
  return false;
}

command(
  {
    pattern: "strike",
    fromMe: false,
    desc: "Add/list/clear disciplinary strikes (Mod+)",
    type: "team",
  },
  async (message, conn) => {
    const args = (getCommandArgs(message.body, "strike") || "").trim();
    const [action, ...rest] = args.split(/\s+/);
    const act = (action || "list").toLowerCase();
    if (!(await requireRank(message, conn, act === "clear" ? "admin" : "mod"))) return;

    const target = targetFrom(message, rest.join(" "));
    if (!target) {
      await replyFail(conn, message, await tr(
        `Usage: \`${BOT_INFO.PREFIX}strike add <user> <reason>\` / \`${BOT_INFO.PREFIX}strike list <user>\` / \`${BOT_INFO.PREFIX}strike clear <user>\``,
        `Benutzung: \`${BOT_INFO.PREFIX}strike add <User> <Grund>\` / \`${BOT_INFO.PREFIX}strike list <User>\` / \`${BOT_INFO.PREFIX}strike clear <User>\``
      ));
      return;
    }

    if (act === "add") {
      const reason = rest.slice(1).join(" ").trim();
      if (!reason) {
        await replyFail(conn, message, await tr("Give a reason.", "Gib einen Grund an."));
        return;
      }
      const count = await addStrike(target, reason, message.sender);
      await auditMessage(message, { action: "team.strike.add", target, reason });
      await replyOk(conn, message, await tr(
        `Strike ${count} for *${await displayName(target)}*. Reason: ${reason}`,
        `Strike ${count} für *${await displayName(target)}*. Grund: ${reason}`
      ));
      return;
    }

    if (act === "clear") {
      const ok = await clearStrikes(target);
      await auditMessage(message, { action: "team.strike.clear", target });
      await replyOk(conn, message, await tr(
        ok ? `Strikes cleared for *${await displayName(target)}*.` : `No strikes for *${await displayName(target)}*.`,
        ok ? `Strikes für *${await displayName(target)}* gelöscht.` : `Keine Strikes für *${await displayName(target)}*.`
      ));
      return;
    }

    const strikes = await getStrikes(target);
    if (!strikes.length) {
      await reply(conn, message, await tr(`*${await displayName(target)}* has no strikes.`, `*${await displayName(target)}* hat keine Strikes.`));
      return;
    }
    const lines = [`*Strikes: ${await displayName(target)} (${strikes.length})*`];
    strikes.forEach((s, i) => {
      const date = new Date(s.ts || Date.now()).toLocaleDateString("de-DE");
      lines.push(`${i + 1}. ${s.reason} _(${date})_`);
    });
    await reply(conn, message, lines.join("\n"));
  }
);

command(
  {
    pattern: "teamnote",
    fromMe: false,
    desc: "Set/show/clear an internal team note (Team+)",
    type: "team",
  },
  async (message, conn) => {
    const args = (getCommandArgs(message.body, "teamnote") || "").trim();
    const [action, ...rest] = args.split(/\s+/);
    const act = (action || "show").toLowerCase();
    if (!(await requireRank(message, conn, "team"))) return;

    const target = targetFrom(message, rest.join(" "));
    if (!target) {
      await replyFail(conn, message, await tr(
        `Usage: \`${BOT_INFO.PREFIX}teamnote set <user> <text>\` / \`${BOT_INFO.PREFIX}teamnote show <user>\` / \`${BOT_INFO.PREFIX}teamnote clear <user>\``,
        `Benutzung: \`${BOT_INFO.PREFIX}teamnote set <User> <Text>\` / \`${BOT_INFO.PREFIX}teamnote show <User>\` / \`${BOT_INFO.PREFIX}teamnote clear <User>\``
      ));
      return;
    }

    if (act === "set") {
      const text = rest.slice(1).join(" ").trim();
      if (!text) {
        await replyFail(conn, message, await tr("Give a note.", "Gib eine Notiz an."));
        return;
      }
      await setTeamNote(target, text, message.sender);
      await auditMessage(message, { action: "team.note.set", target });
      await replyOk(conn, message, await tr(`Note saved for *${await displayName(target)}*.`, `Notiz gespeichert für *${await displayName(target)}*.`));
      return;
    }

    if (act === "clear") {
      await clearTeamNote(target);
      await auditMessage(message, { action: "team.note.clear", target });
      await replyOk(conn, message, await tr(`Note cleared for *${await displayName(target)}*.`, `Notiz gelöscht für *${await displayName(target)}*.`));
      return;
    }

    const note = await getTeamNote(target);
    if (!note) {
      await reply(conn, message, await tr(`No note for *${await displayName(target)}*.`, `Keine Notiz für *${await displayName(target)}*.`));
      return;
    }
    await reply(conn, message, `*Team note: ${await displayName(target)}*\n${note.text}`);
  }
);

command(
  {
    pattern: "banvote",
    fromMe: false,
    desc: "Team ban vote: start/yes/no/status/cancel (Team+)",
    type: "team",
  },
  async (message, conn) => {
    const args = (getCommandArgs(message.body, "banvote") || "").trim();
    const [action, ...rest] = args.split(/\s+/);
    const act = (action || "status").toLowerCase();
    if (!(await requireRank(message, conn, "team"))) return;

    if (act === "status") {
      const votes = await listBanVotes();
      if (!votes.length) {
        await reply(conn, message, await tr("_(no open ban votes)_", "_(keine offenen Ban-Abstimmungen)_"));
        return;
      }
      const lines = ["*Open ban votes*"];
      for (const vote of votes) {
        const tally = await voteTally(vote.number);
        lines.push(`• *${await displayName(vote.number)}* — ${tally?.yes || 0}✅ / ${tally?.no || 0}❌ — ${vote.reason}`);
      }
      await reply(conn, message, lines.join("\n"));
      return;
    }

    const target = targetFrom(message, rest.join(" "));
    if (!target) {
      await replyFail(conn, message, await tr(
        `Usage: \`${BOT_INFO.PREFIX}banvote start <user> <reason>\` / \`${BOT_INFO.PREFIX}banvote yes|no|status|cancel\``,
        `Benutzung: \`${BOT_INFO.PREFIX}banvote start <User> <Grund>\` / \`${BOT_INFO.PREFIX}banvote yes|no|status|cancel\``
      ));
      return;
    }

    if (act === "start") {
      const reason = rest.slice(1).join(" ").trim();
      if (!reason) {
        await replyFail(conn, message, await tr("Give a reason.", "Gib einen Grund an."));
        return;
      }
      if (await getBanVote(target)) {
        await replyFail(conn, message, await tr(
          "There is already an open vote for that user.",
          "Für diesen User läuft bereits eine Abstimmung."
        ));
        return;
      }
      await startBanVote(target, reason, message.sender);
      await castBanVote(target, message.sender, "yes");
      await auditMessage(message, { action: "team.banvote.start", target, reason });
      await replyOk(conn, message, await tr(
        `Ban vote started for *${await displayName(target)}*. Reason: ${reason}\nTeam: \`${BOT_INFO.PREFIX}banvote yes|no\``,
        `Ban-Abstimmung gestartet für *${await displayName(target)}*. Grund: ${reason}\nTeam: \`${BOT_INFO.PREFIX}banvote yes|no\``
      ));
      return;
    }

    if (act === "cancel") {
      const vote = await getBanVote(target);
      if (!vote) {
        await replyFail(conn, message, await tr("No open vote for that user.", "Keine offene Abstimmung für diesen User."));
        return;
      }
      await closeBanVote(target, "rejected");
      await auditMessage(message, { action: "team.banvote.cancel", target });
      await replyOk(conn, message, await tr("Ban vote cancelled.", "Ban-Abstimmung abgebrochen."));
      return;
    }

    if (act === "yes" || act === "no") {
      const vote = await castBanVote(target, message.sender, act);
      if (!vote) {
        await replyFail(conn, message, await tr("No open vote for that user.", "Keine offene Abstimmung für diesen User."));
        return;
      }
      const tally = await voteTally(target);
      await auditMessage(message, { action: `team.banvote.${act}`, target });
      if (await isBanVotePassed(target)) {
        await closeBanVote(target, "passed");
        await botBanUser(target, vote.reason);
        await systemLog("warn", `🗳️ Ban vote passed for ${target} — ${vote.reason}`);
        await replyOk(conn, message, await tr(
          `Ban vote passed (${tally.yes}✅ / ${tally.no}❌). *${await displayName(target)}* is banned.`,
          `Ban-Abstimmung angenommen (${tally.yes}✅ / ${tally.no}❌). *${await displayName(target)}* ist gebannt.`
        ));
      } else {
        await replyOk(conn, message, await tr(
          `Vote recorded: ${act === "yes" ? "✅" : "❌"} · ${tally.yes}✅ / ${tally.no}❌ (need ${MIN_YES_VOTES}+ yes and a majority).`,
          `Stimme erfasst: ${act === "yes" ? "✅" : "❌"} · ${tally.yes}✅ / ${tally.no}❌ (${MIN_YES_VOTES}+ Ja und Mehrheit nötig).`
        ));
      }
      return;
    }

    const vote = await getBanVote(target);
    if (!vote) {
      await reply(conn, message, await tr("No open vote for that user.", "Keine offene Abstimmung für diesen User."));
      return;
    }
    const tally = await voteTally(target);
    await reply(conn, message, await tr(
      `*Ban vote: ${await displayName(target)}*\n${vote.reason}\n${tally.yes}✅ / ${tally.no}❌ · started by ${await displayName(vote.by)}`,
      `*Ban-Abstimmung: ${await displayName(target)}*\n${vote.reason}\n${tally.yes}✅ / ${tally.no}❌ · gestartet von ${await displayName(vote.by)}`
    ));
  }
);

command(
  {
    pattern: "teamlog",
    fromMe: false,
    desc: "Show recent team/moderation audit entries (Team+)",
    type: "team",
  },
  async (message, conn) => {
    if (!(await requireRank(message, conn, "team"))) return;
    const arg = (getCommandArgs(message.body, "teamlog") || "").trim();
    const limit = Math.min(25, Math.max(1, Number.parseInt(arg, 10) || 10));
    const entries = await queryAudit({ limit: 100 });
    const relevant = entries.filter((entry) =>
      /^(team\.|cmd\.warn|cmd\.mute|cmd\.kick|cmd\.ban|warn|mute|kick|ban)/i.test(String(entry.action || ""))
    );
    if (!relevant.length) {
      await reply(conn, message, await tr("_(no team audit entries)_", "_(keine Team-Audit-Einträge)_"));
      return;
    }
    const lines = [`*Team log (${relevant.length})*`];
    for (const entry of relevant.slice(0, limit)) {
      const date = new Date(entry.ts || entry.timestamp || Date.now()).toLocaleString("de-DE");
      lines.push(`• ${entry.action} — ${entry.target || "—"} ${date}`);
    }
    await reply(conn, message, lines.join("\n"));
  }
);
