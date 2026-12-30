import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { automationRunAcknowledgeRpc, type AutomationView } from "../shared/bots";
import type { AutomationRun } from "../shared/items";
import { serverText, t } from "./i18n";
import { Button, errorText, TextInput, Tip, type Styles } from "./ui";

export function runLabel(run: AutomationRun): string {
  if (run.outcome === "succeeded") return t("Turn finished; deliverable not verified");
  if (run.outcome === "unknown") return t("Execution unknown; not replayed");
  if (run.outcome === "launched") return t("Dispatch accepted; task completion not tracked");
  if (run.status === "skipped") return t("Skipped; no new dispatch");
  return t(run.outcome?.replace(/_/g, " ") ?? "Legacy launch record; completion not verified");
}

function RunDetails({ botId, id, run, styles, navigation }: { botId: string; id: string; run: AutomationRun; styles: Styles; navigation: PluginScreenProps["navigation"] }) {
  const acknowledge = useRpc(automationRunAcknowledgeRpc);
  const queryClient = useQueryClient();
  const [snapshot, setSnapshot] = useState<AutomationRun | null>(null);
  const [note, setNote] = useState("");
  const mutation = useMutation({
    mutationFn: () => acknowledge({ botId, id, at: snapshot!.at, expected: JSON.stringify(snapshot), note }),
    retry: false,
    onSuccess: async () => { setSnapshot(null); setNote(""); await queryClient.invalidateQueries({ queryKey: ["bots"] }); },
  });
  const mayAcknowledge = !run.acknowledgedAt && (run.outcome === "unknown" || (run.delivery === "uncertain" && !["running", "waiting_permission"].includes(run.outcome ?? "") && run.status !== "running"));
  return <View style={{ gap: 6, paddingVertical: 10, minWidth: 0 }}>
    <Text style={styles.title}>{runLabel(run)}</Text>
    <Text selectable style={styles.small}>{t("Attempt: {id}\nRecorded: {at}\nOccurrence: {slot}\nTrigger: {trigger}\nPhase: {phase}\nAgent: {agent}\nTurn: {turn}", { id: run.id ?? t("legacy identity unavailable"), at: run.at, slot: run.slot ?? t("manual or legacy"), trigger: t(run.trigger ?? "unknown"), phase: t(run.phase ?? "not recorded"), agent: run.agentId ?? t("not recorded"), turn: run.turnId ?? t("not observed") })}</Text>
    <Text selectable style={styles.small}>{t("Started: {started}\nEnded: {ended}\nLast observed: {observed}", { started: run.startedAt ?? t("unknown"), ended: run.endedAt ?? t("unknown"), observed: run.observedAt ?? t("unknown") })}</Text>
    <Text style={styles.small}>{t("Delivery: {delivery}. Evidence: deliverable not verified. Usage unknown; no token, cost or runtime budget is enforced.", { delivery: t(run.delivery ?? "not tracked") })}</Text>
    {Array.from(new Set([run.note, run.dispatchNote, run.deliveryNote].filter((value): value is string => !!value))).map((text) => <Text key={text} selectable style={styles.body}>{serverText(text)}</Text>)}
    {run.acknowledgedAt ? <Text selectable style={styles.small}>{t("Tracking acknowledged: {at}. Execution or delivery may still exist. This is not success or stopping.", { at: run.acknowledgedAt })}{"\n"}{run.acknowledgementNote}</Text> : null}
    <View style={styles.row}>
      {run.agentId && navigation ? <Button kind="quiet" size="small" label={t("Inspect native agent")} styles={styles} flush="start" onPress={() => navigation.openAgent({ agentId: run.agentId! })} /> : null}
      {mayAcknowledge && !snapshot ? <Button kind="quiet" size="small" label={t("Acknowledge unknown tracking…")} styles={styles} flush={run.agentId && navigation ? undefined : "start"} onPress={() => setSnapshot(structuredClone(run))} /> : null}
    </View>
    {snapshot ? <View style={{ gap: 8 }}>
      <Text style={styles.body}>{t("Release tracking capacity only. Execution or delivery may still exist. This does not stop work, send again or mark success. Inspect the exact agent and Home Chat first.")}</Text>
      <TextInput styles={styles} accessibilityLabel={t("Reason for acknowledging unknown automation tracking")} style={[styles.input, { minHeight: 64 }]} multiline value={note} onChangeText={setNote} maxLength={2000} />
      <View style={styles.row}>
        <Button kind="secondary" size="small" label={t(mutation.isPending ? "Acknowledging…" : "Release tracking with warning")} disabled={mutation.isPending || !note.trim()} styles={styles} onPress={() => mutation.mutate()} />
        <Button kind="quiet" size="small" label={t("Keep tracking")} disabled={mutation.isPending} styles={styles} onPress={() => setSnapshot(null)} />
        {JSON.stringify(snapshot) !== JSON.stringify(run) ? <Button kind="quiet" size="small" label={t("Review refreshed snapshot")} disabled={mutation.isPending} styles={styles} onPress={() => { setSnapshot(structuredClone(run)); mutation.reset(); }} /> : null}
      </View>
      {mutation.error ? <Text accessibilityRole="alert" style={styles.danger}>{t("{error} Refresh saved runs, then inspect and acknowledge the new snapshot. Your note is retained.", { error: errorText(mutation.error) })}</Text> : null}
    </View> : null}
  </View>;
}

export function AutomationRuns({ botId, automation, styles, navigation }: { botId: string; automation: AutomationView; styles: Styles; navigation: PluginScreenProps["navigation"] }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(5);
  const queryClient = useQueryClient();
  const refresh = useMutation({ mutationFn: () => queryClient.refetchQueries({ queryKey: ["bots"], type: "active" }, { throwOnError: true }), retry: false });
  return <View style={{ gap: 6, minWidth: 0 }}>
    <Tip styles={styles} accessibilityRole="button" accessibilityLabel={t("Runs for {name}", { name: automation.name })} accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={{ paddingVertical: 6 }}>
      <Text style={styles.link}>{open ? t("Hide runs") : t("Runs ({count})", { count: automation.runs.length })}</Text>
    </Tip>
    {open ? <>
      <Text style={styles.small}>{t("Saved observations, not independent proof. Up to 20 active or unknown runs per bot; 100 protected records per automation. Unknowns are never automatically replayed.")}</Text>
      <Button kind="quiet" size="small" label={t(refresh.isPending ? "Refreshing…" : "Refresh saved runs")} disabled={refresh.isPending} styles={styles} flush="start" onPress={() => refresh.mutate()} />
      {refresh.error ? <Text accessibilityRole="alert" style={styles.danger}>{t("Could not refresh: {error}. Saved observations remain below.", { error: errorText(refresh.error) })}</Text> : null}
      {!automation.runs.length ? <Text style={styles.small}>{t("No runs recorded. Scheduled and Run now attempts will appear here.")}</Text> : null}
      {automation.runs.slice(0, shown).map((run) => <RunDetails key={run.id ?? run.at} botId={botId} id={automation.id} run={run} styles={styles} navigation={navigation} />)}
      {automation.runs.length > shown ? <Button kind="quiet" size="small" label={t("Show next {count} runs", { count: Math.min(5, automation.runs.length - shown) })} styles={styles} flush="start" onPress={() => setShown(shown + 5)} /> : null}
    </> : null}
  </View>;
}
