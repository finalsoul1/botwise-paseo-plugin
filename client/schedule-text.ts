import type { AutomationView } from "../shared/bots";
import { parseRecurrence, RECURRENCE_DAYS, RECURRENCE_MONTHS, recurrenceError, summarizeRecurrence, type Recurrence } from "../shared/automation-recurrence";
import { locale, t } from "./i18n";

const korean = (): boolean => locale().split("-")[0] === "ko";
const sorted = (values: number[]): number[] => [...new Set(values)].sort((a, b) => a - b);
const dayNames = (days: number[]): string => sorted(days).map((day) => t(RECURRENCE_DAYS[day]!)).join(", ");
const clock = (hour: number, minute: number): string => `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

// The shared summary also goes to agents and the server, so the Korean wording is built here instead of there.
export function recurrenceText(recurrence: Recurrence): string {
  if (!korean()) return summarizeRecurrence(recurrence);
  const error = recurrenceError(recurrence);
  if (error) return t(error);
  const { time } = recurrence;
  const minute = Number(recurrence.minute);
  const day = Number(recurrence.monthDay);
  switch (recurrence.kind) {
    case "interval": return t("Every {count} minutes, counted from the last run. A run missed by more than 30 minutes is skipped.", { count: Number(recurrence.everyMinutes) });
    case "hourly": {
      const step = Number(recurrence.everyHours);
      if (step === 1) return t("Every hour at minute {minute}.", { minute });
      const times = Array.from({ length: Math.ceil(24 / step) }, (_, index) => clock(index * step, minute)).join(", ");
      return t("At {times} each day. Resets at midnight, not an elapsed interval.", { times });
    }
    case "daily": return t("Every day at {time}.", { time });
    case "weekdays": return t("Monday to Friday at {time}.", { time });
    case "weekly": return t("{days} at {time}.", { days: dayNames(recurrence.weekdays), time });
    case "monthly": return t("Day {day} of every month at {time}. Months without this day are skipped.", { day, time });
    case "yearly": {
      const month = Number(recurrence.month);
      return t(month === 2 && day === 29 ? "{month} {day} each year at {time}. Non-leap years are skipped." : "{month} {day} each year at {time}.", { month: t(RECURRENCE_MONTHS[month - 1]!), day, time });
    }
    case "cron": return t("Custom cron: {cron}. Checked by the server when saved.", { cron: recurrence.cron });
  }
}

function listed(field: string, min: number, max: number): number[] | null {
  const values: number[] = [];
  for (const part of field.split(",")) {
    const found = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!found) return null;
    const from = Number(found[1]);
    const to = Number(found[2] ?? found[1]);
    if (from < min || to > max || from > to) return null;
    for (let value = from; value <= to; value++) values.push(value);
  }
  return sorted(values);
}

function cronDays(field: string): string | null {
  if (field === "*") return t("Every day");
  const days = listed(field, 0, 7);
  if (!days) return null;
  const week = sorted(days.map((day) => day % 7));
  if (week.length === 7) return t("Every day");
  if (week.join() === "1,2,3,4,5") return t("Weekdays");
  if (week.join() === "0,6") return t("Weekends");
  return t("Every {days}", { days: dayNames(week) });
}

function cronText(cron: string): string {
  const plain = t("Cron {cron}", { cron });
  const [minute, hour, day, month, weekday, extra] = cron.trim().split(/\s+/);
  if (!weekday || extra !== undefined || day !== "*" || month !== "*") return plain;
  const days = cronDays(weekday);
  if (!days) return plain;
  const range = /^(\d+)-(\d+)$/.exec(hour!);
  const step = /^\*\/(\d+)$/.exec(minute!)?.[1];
  if (step && Number(step) > 0 && 60 % Number(step) === 0) {
    if (hour === "*") return t("{days}, every {count} minutes", { days, count: step });
    if (range && listed(hour!, 0, 23)) return t("{days}, every {count} minutes from {from} to {to}", { days, count: step, from: clock(Number(range[1]), 0), to: clock(Number(range[2]), 60 - Number(step)) });
    return plain;
  }
  const minutes = listed(minute!, 0, 59);
  if (!minutes) return plain;
  if (minutes.length === 1 && hour === "*") return t("{days}, every hour at minute {minute}", { days, minute: minutes[0]! });
  const hours = listed(hour!, 0, 23);
  if (!hours) return plain;
  if (minutes.length === 1 && range && hours.length > 3) return t("{days}, hourly from {from} to {to}", { days, from: clock(hours[0]!, minutes[0]!), to: clock(hours.at(-1)!, minutes[0]!) });
  const times = hours.flatMap((value) => minutes.map((at) => clock(value, at)));
  return times.length <= 8 ? t("{days} at {time}", { days, time: times.join(", ") }) : plain;
}

// `when` is the server's English wording; its schedule is what the Korean is built from.
export function automationWhen({ when, schedule, after }: Pick<AutomationView, "when" | "schedule" | "after">): string {
  if (!korean()) return when;
  if (after?.length) return t("After {names}", { names: when.replace(/^After /, "") });
  const recurrence = parseRecurrence(schedule);
  const { time } = recurrence;
  const minute = Number(recurrence.minute);
  switch (recurrence.kind) {
    case "interval": {
      const minutes = Number(recurrence.everyMinutes);
      return minutes % 60 === 0 ? t("Every {count} hours after the last run", { count: minutes / 60 }) : t("Every {count} minutes", { count: minutes });
    }
    case "hourly": return Number(recurrence.everyHours) === 1 ? t("Every hour at minute {minute}", { minute }) : t("Every {count} hours from midnight at minute {minute}", { count: Number(recurrence.everyHours), minute });
    case "daily": return t("{days} at {time}", { days: t("Every day"), time });
    case "weekdays": return t("{days} at {time}", { days: t("Weekdays"), time });
    case "weekly": return t("{days} at {time}", { days: t("Every {days}", { days: dayNames(recurrence.weekdays) }), time });
    case "monthly": return t("Day {day} of every month at {time}", { day: Number(recurrence.monthDay), time });
    case "yearly": return t("{month} {day} each year at {time}", { month: t(RECURRENCE_MONTHS[Number(recurrence.month) - 1]!), day: Number(recurrence.monthDay), time });
    case "cron": return cronText(recurrence.cron);
  }
}
