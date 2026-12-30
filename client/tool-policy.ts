import { t } from "./i18n";

// One line per provider whose Paseo tool policy blocks some of Botwise's tools; none when nothing is blocked.
export function toolPolicyLines(blocked: readonly { provider: string; tools: readonly string[] }[]): string[] {
  return blocked.filter((entry) => entry.tools.length).map((entry) => t("Blocked by tool policy for {provider}: {tools}", { provider: entry.provider, tools: entry.tools.join(", ") }));
}
