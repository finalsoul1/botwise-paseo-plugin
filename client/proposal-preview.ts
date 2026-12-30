import type { Proposal } from "../shared/workflows";
import { t } from "./i18n";

export type PreviewField = { label: string; value: string };
export function proposalPreview(change: Proposal["change"]): PreviewField[] {
  if (change.kind === "profile") return Object.entries(change.change).map(([key, value]) => ({ label: t(key === "soul" ? "Instructions" : key === "name" ? "Name" : "Purpose"), value: value ?? "" }));
  if (change.kind === "skill") {
    const input = change.change;
    return [{ label: t("Skill"), value: input.id }, { label: t("Action"), value: t(input.action) }, ...(input.action === "save" ? [{ label: t("Workflow"), value: input.text }] : input.action === "toggle" ? [{ label: t("Availability"), value: t(input.enabled ? "Enabled" : "Disabled") }] : [])];
  }
  if (change.kind === "create-bot") return [
    { label: t("Name"), value: change.input.name }, { label: t("Purpose"), value: change.input.purpose },
    { label: t("Runtime & permissions"), value: JSON.stringify({ provider: change.input.provider, model: change.input.model, mode: change.input.modeId, thinking: change.input.thinkingOptionId, options: change.input.providerOptions }, null, 2) },
    { label: t("Working folder"), value: change.input.cwd || t("New private home folder") },
  ];
  if (change.kind === "workspace") return [
    { label: t("Project"), value: change.projectName }, { label: t("Where"), value: change.isolation !== "worktree" ? t("The project's own folder") : change.base ? t("New branch {branch} from {base}", { branch: String(change.branch), base: change.base }) : t("New branch {branch}", { branch: String(change.branch) }) },
    { label: t("Title"), value: change.title }, { label: t("First prompt"), value: change.prompt }, { label: t("Asked from"), value: change.thread },
  ];
  if (change.kind === "automation") return [{ label: t("Automation"), value: change.id }, { label: t("Action"), value: t(change.action) }];
  return [{ label: t("Name"), value: change.name }, { label: t("Task"), value: change.prompt }, { label: t("Schedule"), value: JSON.stringify(change.schedule, null, 2) }, { label: t("Runs in"), value: t(change.runIn === "home" ? "Home Chat" : change.runIn === "background" ? "Background, report to Home Chat" : "Its own workspace, a new tab each run") }, { label: t("Runtime & permissions"), value: change.runtime ? JSON.stringify(change.runtime, null, 2) : t("Use bot settings (Home Chat retains its existing configuration)") }];
}
