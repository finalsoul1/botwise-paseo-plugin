import { type Bot, LOOK_AROUND_LABELS, WORKER_FAST_MODES } from "../shared/bots";
import type { HomeData } from "../shared/bots";
import { serverText, t } from "./i18n";

export type FollowUpRow = HomeData["followUps"][number];

// The words Settings shows for each worker mode, per provider.
export function workerModeChoices(provider: string): Array<{ value: "fast" | "chat"; label: string }> {
  const fast = WORKER_FAST_MODES[provider.split("/")[0]];
  return [
    ...(fast ? [{ value: "fast" as const, label: t("Fast: {mode}", { mode: fast.label }) }] : []),
    { value: "chat", label: t("Same as chat") },
  ];
}

export function workerModeHint(bot: Pick<Bot, "provider" | "workerMode">): string {
  const fast = WORKER_FAST_MODES[bot.provider.split("/")[0]];
  if (bot.workerMode.kind === "chat" || !fast) return t("Workers ask for approval the same way this bot's chats do.");
  return fast.checked
    ? t("Workers run in their own worktree without stopping for routine approvals. {mode} still checks risky actions.", { mode: fast.label })
    : t("Workers run in their own worktree and approve every action themselves. There is no safety check.");
}

export function workerModeSummary(bot: Pick<Bot, "provider" | "workerMode" | "wakeOnEvents" | "followUp">): string {
  const fast = WORKER_FAST_MODES[bot.provider.split("/")[0]];
  const mode = bot.workerMode.kind === "fast" && fast ? fast.label : t("Same as chat");
  const follow = bot.followUp.on ? t("follow-up {every}", { every: t(LOOK_AROUND_LABELS[bot.followUp.every]).toLowerCase() }) : t("follow-up off");
  return `${mode} · ${t(bot.wakeOnEvents ? "told when workers end" : "not told when workers end")} · ${follow}`;
}

const RESULT_WORDS: Record<FollowUpRow["result"], string> = {
  sent: "Sent",
  nothing: "Nothing to follow up",
  escalated: "Nothing sent",
  "skipped-permission": "Skipped: Home Chat was waiting on your approval",
  "skipped-paused": "Skipped: bot paused",
  failed: "Not sent",
  uncertain: "Delivery uncertain, not resent",
};

export function followUpLine(row: FollowUpRow): string {
  const parts = [t(RESULT_WORDS[row.result])];
  if (row.items.length) parts.push(t(row.items.length === 1 ? "{count} item" : "{count} items", { count: row.items.length }));
  if (row.escalated.length) parts.push(t("{items} moved to Needs you", { items: row.escalated.map((n) => `#${n}`).join(", ") }));
  if (row.note && (row.result === "failed" || row.result === "uncertain")) parts.push(serverText(row.note));
  return parts.join(" · ");
}
