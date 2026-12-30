import { type PluginSurfaceProps, useRpc, useSettings } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { SettingsCard, SettingsSection, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { Text } from "react-native";
import { type SidebarMode, sidebarSettings, toolPolicyRpc } from "../shared/bots";
import { toolPolicyLines } from "./tool-policy";
import { fontScale } from "./font-scale";
import { serverText, t } from "./i18n";

export const SIDEBAR_MODES: ReadonlyArray<{ value: SidebarMode; label: string }> = [
  { value: "needs-you", label: "Only bots that need you" },
  { value: "all", label: "All bots" },
];

// The saved choice, and a setter that saves against the revision on screen. Loading and unreadable settings
// fall back to the default for display, without saving it.
export function useSidebarMode(): { mode: SidebarMode; setMode(mode: SidebarMode): Promise<boolean>; ready: boolean; saveError: string | null } {
  const settings = useSettings(sidebarSettings);
  const ready = settings.status === "ready";
  return {
    mode: ready ? settings.values.show : "needs-you",
    ready,
    saveError: settings.saveError,
    setMode: (show) => (settings.status === "ready" ? settings.save({ ...settings.values, show }, settings.revision) : Promise.resolve(false)),
  };
}

export function SidebarSettingsScreen({ theme }: PluginSurfaceProps) {
  const readPolicy = useRpc(toolPolicyRpc);
  const policy = useQuery({ queryKey: ["bots", "tool-policy"], queryFn: () => readPolicy({}) });
  const font = fontScale(theme.fontSize);
  const { mode, setMode, ready, saveError } = useSidebarMode();
  const settings = useSettings(sidebarSettings);
  const values = settings.status === "ready" ? settings.values : sidebarSettings.schema.parse({});
  const save = (patch: Partial<typeof values>) => { if (settings.status === "ready") void settings.save({ ...settings.values, ...patch }, settings.revision); };
  return (
    <SettingsSection title={t("Sidebar")}>
      <SettingsCard>
        <SettingsSelect
          label={t("Bots in the sidebar")}
          hint={t("Saved on this device. With All bots, bots that need you are listed first.")}
          value={mode}
          options={SIDEBAR_MODES.map((option) => ({ ...option, label: t(option.label) }))}
          disabled={!ready}
          error={saveError && serverText(saveError)}
          onValueChange={(value) => void setMode(value)}
        />
        <SettingsSelect label={t("Chat sort order")} value={values.chatSort} options={[{ value: "attention", label: t("Needs attention first") }, { value: "recent", label: t("Most recent first") }]} disabled={settings.status !== "ready"} onValueChange={(chatSort) => save({ chatSort })} />
        <SettingsSwitch label={t("Mute inactive chats")} hint={t("Make settled chat content monochrome at your chosen opacity. State indicators keep their colors. Working, starting, approvals, errors and unread chats stay bright. Hover or keyboard focus restores color and opacity. Reduces contrast; does not mute notifications.")} value={values.muteInactiveChats} disabled={settings.status !== "ready"} onValueChange={(muteInactiveChats) => save({ muteInactiveChats })} />
        <SettingsSelect label={t("Muted chat opacity")} hint={t("Saved on this device. Default: 75%. At 100%, inactive chats are monochrome without fading.")} value={String(values.mutedChatOpacity)} options={Array.from({ length: 16 }, (_, index) => ({ value: String(25 + index * 5), label: `${25 + index * 5}%` }))} disabled={settings.status !== "ready" || !values.muteInactiveChats} onValueChange={(value) => save({ mutedChatOpacity: Number(value) })} />
      </SettingsCard>
      {!ready ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: font(13) }}>{t("Loading settings…")}</Text> : null}
      {toolPolicyLines(policy.data?.blocked ?? []).map((line) => <Text key={line} style={{ color: theme.colors.foregroundMuted, fontSize: font(13) }}>{line}</Text>)}
    </SettingsSection>
  );
}
