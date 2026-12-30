import type { HomeData } from "../shared/bots";
import { dateLocale, t } from "./i18n";

export type BotStat = { id: "needs" | "working" | "waiting" | "next"; label: string; value: string; attention: boolean };

function nextRunText(iso: string | null, now: Date): string {
  if (!iso) return t("None");
  const at = new Date(iso);
  const minutes = Math.round((at.getTime() - now.getTime()) / 60_000);
  if (minutes <= 1) return t("Now");
  if (minutes < 60) return t("{count} min", { count: minutes });
  if (minutes < 24 * 60) return t("{count} h", { count: Math.round(minutes / 60) });
  return at.toLocaleDateString(dateLocale(), { weekday: "short" });
}

// The four numbers under a bot's header: what needs the owner, what is moving, what is parked, and the next run.
// Items and open chats waiting on the owner.
export function needsCount(data: Pick<HomeData, "items" | "conversations">): number {
  return data.items.filter((item) => item.status === "needs_you").length + data.conversations.filter((conversation) => !conversation.archived && conversation.needsYou).length;
}

export function botStats(data: Pick<HomeData, "items" | "conversations" | "automations">, now = new Date()): BotStat[] {
  const needs = needsCount(data);
  const working = data.items.filter((item) => item.status === "working").length;
  const waiting = data.items.filter((item) => item.status === "waiting").length;
  const next = data.automations.filter((automation) => automation.active && automation.next).map((automation) => automation.next!).sort()[0] ?? null;
  return [
    { id: "needs", label: t("Needs you"), value: String(needs), attention: needs > 0 },
    { id: "working", label: t("In progress"), value: String(working), attention: false },
    { id: "waiting", label: t("Waiting"), value: String(waiting), attention: false },
    { id: "next", label: t("Next run"), value: nextRunText(next, now), attention: false },
  ];
}

// A bot's state in one or two words, for its status pill.
export function botStatusWord(data: Pick<HomeData, "bot" | "items" | "conversations">): { word: string; tone: "warning" | "active" | "muted" } {
  if (!data.bot.enabled) return { word: t("Paused"), tone: "muted" };
  const open = data.conversations.filter((conversation) => !conversation.archived);
  if (open.some((conversation) => conversation.needsYou) || data.items.some((item) => item.status === "needs_you")) return { word: t("Needs you"), tone: "warning" };
  if (open.some((conversation) => conversation.status === "running") || data.items.some((item) => item.status === "working")) return { word: t("Working"), tone: "active" };
  return { word: t("Idle"), tone: "muted" };
}
