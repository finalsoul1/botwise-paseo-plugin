import type { BotTemplate } from "../shared/templates";
import { t } from "./i18n";

export function templatePreviewSummary(template: Pick<BotTemplate, "connectors" | "schedules" | "events">): string[] {
  return [
    ...(template.connectors.length ? [t("Works best with: {connectors}. Set up in Connectors.", { connectors: template.connectors.join(", ") })] : []),
    ...(template.schedules.length ? [t(template.schedules.length === 1 ? "{count} schedule included, starts off: {times}." : "{count} schedules included, starts off: {times}.", { count: template.schedules.length, times: template.schedules.map((schedule) => t(schedule.when)).join("; ") })] : []),
    ...(template.events.length ? [t(template.events.length === 1 ? "{count} event trigger to set up in Connectors." : "{count} event triggers to set up in Connectors.", { count: template.events.length })] : []),
  ];
}
