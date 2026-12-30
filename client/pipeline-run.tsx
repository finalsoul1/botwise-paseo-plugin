import { Children, type ComponentProps, useState } from "react";
import { Text as NativeText, type TextProps, View } from "react-native";
import type { PipelineInstance, PipelineRun, PipelineStep } from "../shared/pipelines";
import { captureRunConfirmation, confirmationIsStale, confirmedRunAction, type ReviewedRunAction, type RunConfirmation } from "./pipeline-editor-model";
import { pipelineRecoverySummary } from "./pipeline-recovery";
import { Badge, Button, Disclosure, errorText, Field, type Styles, TextInput } from "./ui";
import { serverText, t } from "./i18n";

// pipeline-run.test.ts looks for some of the wording in this source, so that text stays plain and is translated here.
function Text({ labels = false, children, ...props }: TextProps & { labels?: boolean }) {
  return <NativeText {...props}>{labels ? Children.map(children, (child) => typeof child === "string" ? serverText(t(child)) : child) : children}</NativeText>;
}
const LabelButton = (props: ComponentProps<typeof Button>) => <Button {...props} label={t(props.label)} />;

const stateText = (state: string) => t(state.replace("_", " "));

export type PipelineRunAction = ReviewedRunAction;
export type PipelineRunViewProps = {
  run: PipelineRun;
  onAction(action: PipelineRunAction): Promise<unknown>;
  onOpenAgent(agentId: string): void;
  onBack(): void;
  styles: Styles;
  error?: string | null;
  refreshing?: boolean;
  onRefresh?(): void;
};

function ConfirmationStatus({ confirmation, run, styles }: { confirmation: RunConfirmation; run: PipelineRun; styles: Styles }) {
  return <Text accessibilityRole={confirmationIsStale(confirmation, run) ? "alert" : undefined} style={styles.warning}>{confirmationIsStale(confirmation, run) ? t("Run changed since this confirmation opened. Close it, inspect the latest state and attempt history, then review the action again. Your inspection note is kept.") : t("Reviewing run revision {revision}.", { revision: confirmation.action.expectedRevision })}</Text>;
}

export function PipelineRunView({ run, onAction, onOpenAgent, onBack, styles, error, refreshing, onRefresh }: PipelineRunViewProps) {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [cancel, setCancel] = useState<RunConfirmation | null>(null);
  const ended = ["succeeded", "failed", "canceled"].includes(run.state);
  const recovery = pipelineRecoverySummary(run);
  const act = async (action: PipelineRunAction) => {
    setPending(true); setFailure(null);
    try { await onAction(action); } catch (cause) { setFailure(errorText(cause)); } finally { setPending(false); }
  };
  const counts = run.instances.reduce<Record<string, number>>((result, instance) => ({ ...result, [instance.state]: (result[instance.state] ?? 0) + 1 }), {});
  return <View style={styles.stack}>
    <View style={styles.row}><Button label={t("Back to runs")} kind="quiet" flush="start" styles={styles} onPress={onBack} /></View>
    <Text accessibilityRole="header" style={styles.heading}>{run.definition.name}</Text>
    <View style={styles.row}><Badge label={stateText(run.state)} styles={styles} />{Object.entries(counts).map(([state, count]) => <Text key={state} style={styles.small}>{t("{count} {state}", { count, state: stateText(state) })}</Text>)}</View>
    <Text style={styles.small}>{t("Started {at} · revision {revision} · rework {cycle}/{max}", { at: run.createdAt, revision: run.revision, cycle: run.cycle, max: run.definition.maxCycles })}</Text>
    {refreshing ? <Text accessibilityLiveRegion="polite" style={styles.muted}>{t("Refreshing run…")}</Text> : null}
    {error || failure ? <View style={styles.banner}><Text accessibilityRole="alert" style={styles.danger}>{failure ?? error}</Text>{onRefresh ? <Button label={t("Refresh run state")} styles={styles} onPress={onRefresh} /> : null}</View> : null}
    {run.state === "succeeded" ? <Text style={styles.muted}>{t("Execution succeeded. Reports are not independent verification of deliverables or external effects.")}</Text> : null}
    {run.state === "unknown" ? <Text style={styles.warning}>{t("Execution is uncertain. Inspect exact attempt identities before acknowledging. Unknown work is never automatically retried.")}</Text> : null}
    {recovery.needed ? <View style={styles.panel}>
      <Text labels accessibilityRole="header" style={styles.section}>Recovery overview</Text>
      <Text selectable style={styles.small}>{t("Run: {id}\nRecorded revision: {revision} · {count} uncertain attempts", { id: run.id, revision: run.revision, count: recovery.attempts.length })}</Text>
      <Text style={styles.warning}>{t("Outcome and termination remain uncertain. Acknowledgement records failure, not success or proof that execution stopped. Unknown work is never automatically retried.")}</Text>
      {!recovery.attempts.length ? <Text style={styles.warning}>{t("No uncertain attempt identity is recorded. Inspect run notes and attempt history; do not infer that no work started.")}</Text> : null}
      {recovery.attempts.map((attempt) => <View key={attempt.id} style={styles.listRow}>
        <Text style={styles.title}>{t("{id} · generation {generation} · recorded {state}", { id: attempt.instanceId, generation: attempt.generation, state: stateText(attempt.state) })}</Text>
        <Text labels selectable style={styles.small}>Attempt: {attempt.id}{"\n"}Agent/process identity: {attempt.agentId}{"\n"}Initial message: {attempt.messageId}{"\n"}Exact turn: {attempt.turnId ?? "unknown / not recorded"}{"\n"}Recorded end time: {attempt.endedAt ?? "not recorded"}</Text>
        <Text labels style={styles.warning}>Termination: {attempt.termination}</Text>
        <Text labels selectable style={styles.body}>Recorded evidence: {attempt.note ?? "No termination note recorded."}</Text>
        {attempt.canOpenAgent ? <Button label={t("Inspect exact agent {id}", { id: attempt.agentId })} kind="quiet" styles={styles} onPress={() => onOpenAgent(attempt.agentId)} /> : <Text style={styles.small}>{t("Script process identity is recorded above; no native chat is available.")}</Text>}
      </View>)}
      <Text style={styles.body}>{t("Inspect: compare the exact identities, recorded evidence and external effects before deciding. Reading history does not resume execution.")}</Text>
      <Text style={styles.body}>{t(run.cancelRequested ? "Reconcile cancellation below to request termination through the existing owned-attempt checks. This can archive native agents; it is not read-only inspection and cannot undo external effects. Missing proof remains uncertain." : "Review Cancel run below to request termination through the existing owned-attempt checks. This can archive native agents; it is not read-only inspection and cannot undo external effects. Missing proof remains uncertain.")}</Text>
      <Text style={styles.body}>{t("Record inspection: for an unknown instance, add an inspection note under Steps and mapped instances before acknowledging as failed. Retry and rework remain blocked while termination is unconfirmed; confirmed termination alone does not verify external effects or make replay safe.")}</Text>
      {onRefresh ? <Button label={t("Refresh recorded run")} styles={styles} disabled={pending || refreshing} onPress={onRefresh} /> : null}
    </View> : null}
    {run.definition.steps.some((step) => step.kind === "agent") ? <Disclosure title={t("Native execution and recovery limits")} styles={styles}><Text style={styles.small}>{t("Native attempts use frozen launch settings. Interactive resume, refresh and import are refused because this host cannot verify all saved settings on reopen; interrupted work remains unknown. Read history without resuming execution.")}</Text></Disclosure> : null}
    {(!ended || recovery.attempts.length > 0) && !run.cancelRequested ? <View style={styles.row}>
      {!ended ? <Button label={t(pending ? "Updating…" : run.paused ? "Resume run" : "Pause new attempts")} kind="primary" styles={styles} disabled={pending} onPress={() => void act({ action: run.paused ? "resume" : "pause", expectedRevision: run.revision })} /> : null}
      <Button label={t("Cancel run…")} kind="quiet" styles={styles} disabled={pending} onPress={() => setCancel(captureRunConfirmation(run, { action: "cancel" }))} />
    </View> : null}
    {run.paused ? <Text style={styles.muted}>{t("New admission is paused. Existing execution can continue; pausing does not change its outcome.")}</Text> : null}
    {run.cancelRequested ? <Text style={styles.warning}>{t("Cancellation requested. An uncertain execution is not proof that the process stopped.")}</Text> : null}
    {recovery.attempts.length > 0 && run.cancelRequested ? <View style={styles.row}><LabelButton label="Reconcile cancellation…" styles={styles} disabled={pending} hint={t("Review another termination request for exact owned attempts; this can archive native agents")} onPress={() => setCancel(captureRunConfirmation(run, { action: "cancel" }))} /></View> : null}
    {cancel ? <View style={styles.banner}><Text style={styles.warning}>{t("Cancel waiting work and request termination of owned running or uncertain attempts? Native agents may be archived after exact ownership checks. Only verified termination clears uncertainty. External effects cannot be undone.")}</Text><ConfirmationStatus confirmation={cancel} run={run} styles={styles} /><View style={styles.row}><Button label={t("Confirm cancellation")} kind="danger" styles={styles} disabled={pending || confirmationIsStale(cancel, run)} onPress={() => { const action = confirmedRunAction(cancel, run); setCancel(null); void act(action); }} /><Button label={t("Keep run / review again")} styles={styles} onPress={() => setCancel(null)} /></View></View> : null}
    <Text accessibilityRole="header" style={styles.section}>{t("Steps and mapped instances")}</Text>
    {run.definition.steps.map((step) => <RunStep key={step.id} step={step} run={run} styles={styles} pending={pending} onAction={act} onOpenAgent={onOpenAgent} />)}
    <Disclosure title={t("Reservations and frozen configuration")} summary={t("{used}/{max} attempts · {tokens} tokens · {cents} cents reserved", { used: run.attempts.length, max: run.definition.budget.maxAttempts, tokens: run.reservedTokens, cents: run.reservedCostCents })} styles={styles}>
      <Text style={styles.warning}>{t("Reservation quotas control admission, not billing. Actual usage is not measured here and may be unknown. These are not hard provider billing caps.")}</Text>
      <Text style={styles.body}>{t("Token quota: {tokens}/{maxTokens}. Cost quota: {cents}/{maxCents} cents. Concurrent admission: {concurrent}.", { tokens: run.reservedTokens, maxTokens: run.definition.budget.reservedTokens, cents: run.reservedCostCents, maxCents: run.definition.budget.reservedCostCents, concurrent: run.definition.budget.maxConcurrent })}</Text>
      <Text style={styles.small}>{t("Folder: {folder}. Frozen definition revision: {revision}. Run ID: {id}.", { folder: run.definition.cwd, revision: run.definition.revision, id: run.id })}</Text>
      <Text selectable style={styles.code}>{JSON.stringify({ definition: run.definition, inputs: run.inputs, bots: run.bots }, null, 2)}</Text>
    </Disclosure>
    {run.notes.length ? <Disclosure title={t("Run notes")} styles={styles}>{run.notes.map((note, index) => <Text key={index} selectable style={styles.body}>{serverText(note)}</Text>)}</Disclosure> : null}
  </View>;
}

function RunStep({ step, run, styles, pending, onAction, onOpenAgent }: { step: PipelineStep; run: PipelineRun; styles: Styles; pending: boolean; onAction(action: PipelineRunAction): Promise<void>; onOpenAgent(agentId: string): void }) {
  const [confirm, setConfirm] = useState<RunConfirmation | null>(null);
  const instances = run.instances.filter((instance) => instance.stepId === step.id);
  const affected = new Set([step.id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const candidate of run.definition.steps) if (!affected.has(candidate.id) && candidate.needs.some((id) => affected.has(id))) { affected.add(candidate.id); changed = true; }
  }
  const blocked = run.cancelRequested ? t("Canceled runs cannot rework") : run.cycle >= run.definition.maxCycles ? t("Maximum rework cycles reached") : instances.some((instance) => !["succeeded", "failed", "canceled", "skipped"].includes(instance.state)) ? t("This entire step must have ended") : run.instances.some((instance) => affected.has(instance.stepId) && ["running", "unknown"].includes(instance.state)) || run.attempts.some((attempt) => attempt.terminationUnconfirmed && run.instances.some((instance) => instance.id === attempt.instanceId && affected.has(instance.stepId))) ? t("Affected execution is active or termination is unconfirmed") : null;
  return <View style={styles.listRow}>
    <Text style={styles.section}>{step.title}</Text><Text style={styles.small}>{step.id} · {t(step.kind)} · {t(step.condition === "success" ? "requires success" : "requires ended")}{step.mapInput ? ` · ${t("mapped over {input}", { input: step.mapInput })}` : ""}</Text>
    {instances.map((instance) => <RunInstance key={instance.id} instance={instance} step={step} run={run} styles={styles} pending={pending} onAction={onAction} onOpenAgent={onOpenAgent} />)}
    <Button label={t("Rework {step}…", { step: step.title })} kind="quiet" styles={styles} disabled={pending || !!blocked} hint={blocked ?? t("Reset every mapped instance and descendant; retain attempt history")} onPress={() => setConfirm(captureRunConfirmation(run, { action: "rework", stepId: step.id }))} />
    {confirm ? <View style={styles.banner}><Text style={styles.warning}>{t("Reset {step} and {count} downstream steps? All mapped instances reset, old decisions are invalidated, and attempt history remains. No files or external effects are undone.", { step: step.title, count: affected.size - 1 })}</Text><ConfirmationStatus confirmation={confirm} run={run} styles={styles} /><View style={styles.row}><Button label={t("Confirm whole-step rework")} kind="danger" styles={styles} disabled={pending || !!blocked || confirmationIsStale(confirm, run)} onPress={() => { const action = confirmedRunAction(confirm, run); setConfirm(null); void onAction(action); }} /><Button label={t("Keep results / review again")} styles={styles} onPress={() => setConfirm(null)} /></View></View> : null}
  </View>;
}

function RunInstance({ instance, step, run, styles, pending, onAction, onOpenAgent }: { instance: PipelineInstance; step: PipelineStep; run: PipelineRun; styles: Styles; pending: boolean; onAction(action: PipelineRunAction): Promise<void>; onOpenAgent(agentId: string): void }) {
  const [retry, setRetry] = useState<RunConfirmation | null>(null);
  const [acknowledge, setAcknowledge] = useState<RunConfirmation | null>(null);
  const [note, setNote] = useState("");
  const attempts = run.attempts.filter((attempt) => attempt.instanceId === instance.id);
  const uncertain = attempts.some((attempt) => attempt.terminationUnconfirmed);
  const nextBotId = step.botIds[Math.min(instance.fallbackIndex + 1, step.botIds.length - 1)];
  const nextBot = nextBotId ? run.bots[nextBotId]?.name ?? nextBotId : null;
  const predecessors = run.definition.steps.filter((candidate) => step.needs.includes(candidate.id)).flatMap((candidate) => run.instances.filter((previous) => previous.stepId === candidate.id));
  const gateBlocked = pending || run.paused || run.cancelRequested || run.state === "unknown";
  return <View style={styles.stack}>
    <View style={styles.row}><Text style={styles.title}>{instance.mapIndex === null ? instance.id : t("Item {number}: {item}", { number: instance.mapIndex + 1, item: String(instance.item) })}</Text><Badge label={stateText(instance.state)} styles={styles} /><Text style={styles.small}>{t("generation {generation}", { generation: instance.generation })}</Text></View>
    {instance.note ? <Text selectable style={styles.warning}>{serverText(instance.note)}</Text> : null}
    {instance.result !== null ? <Field label={t(step.kind === "agent" ? "Bot report (not independently verified)" : "Recorded result")} styles={styles}><Text selectable style={styles.body}>{instance.result || t("(empty output)")}</Text></Field> : null}
    {step.kind === "gate" && instance.state === "needs_input" ? <View style={styles.stack}>
      <Text style={styles.section}>{step.question}</Text>
      <Text style={styles.small}>{t("Inspect these direct predecessor reports before deciding. Success choice: {choice}. Other choices record a failed gate.", { choice: String(step.successChoice ?? "") })}</Text>
      {!predecessors.length ? <Text style={styles.muted}>{t("No prerequisite results for this decision.")}</Text> : predecessors.map((previous) => <View key={previous.id} style={styles.listRow}><Text style={styles.title}>{previous.id}: {t(previous.state)}</Text><Text selectable style={styles.body}>{previous.result ?? t("No result recorded")}</Text></View>)}
      <View style={styles.row}>{step.choices.map((choice) => <Button key={choice} label={choice} styles={styles} disabled={gateBlocked} hint={run.paused ? t("Resume the run before deciding") : undefined} onPress={() => void onAction({ action: "gate", instanceId: instance.id, choice, expectedRevision: run.revision })} />)}</View>
    </View> : null}
    {instance.state === "failed" && step.kind !== "gate" && !run.cancelRequested ? <>
      <Button label={uncertain ? t("Retry blocked: termination unconfirmed") : nextBot ? t("Retry with {bot}…", { bot: nextBot }) : t("Retry script…")} styles={styles} disabled={pending || uncertain} hint={t(uncertain ? "Acknowledgement does not prove execution stopped; inspect it instead" : "Explicit retry is only available after a confirmed failure")} onPress={() => setRetry(captureRunConfirmation(run, { action: "retry", instanceId: instance.id }))} />
      {retry ? <View style={styles.banner}><Text style={styles.warning}>{nextBot ? t("Start another attempt with {bot}? Previous side effects remain, and a new reservation is consumed.", { bot: nextBot }) : t("Start another attempt of this trusted script? Previous side effects remain, and a new reservation is consumed.")}</Text><ConfirmationStatus confirmation={retry} run={run} styles={styles} /><View style={styles.row}><Button label={t("Confirm failed-attempt retry")} styles={styles} disabled={pending || uncertain || confirmationIsStale(retry, run)} onPress={() => { const action = confirmedRunAction(retry, run); setRetry(null); void onAction(action); }} /><Button label={t("Keep failed state / review again")} kind="quiet" styles={styles} onPress={() => setRetry(null)} /></View></View> : null}
    </> : null}
    {instance.state === "unknown" ? <View style={styles.stack}>
      <Text style={styles.warning}>{t("Inspect the attempt history and native chat below. Acknowledgement records failure, not success or proof of termination. It does not make replay safe.")}</Text>
      <Field label={t("Inspection note (required, 1 to 2000 characters)")} styles={styles}><TextInput styles={styles} accessibilityLabel={t("Inspection note for {id}", { id: instance.id })} style={styles.input} value={note} multiline maxLength={2_000} onChangeText={setNote} /></Field>
      <Button label={t("Acknowledge unknown as failed…")} styles={styles} disabled={pending || !note.trim()} onPress={() => setAcknowledge(captureRunConfirmation(run, { action: "acknowledge", instanceId: instance.id, note: note.trim() }))} />
      {acknowledge ? <View style={styles.banner}><Text style={styles.warning}>{t("Record this inspection note and mark the uncertain attempt failed? No termination or successful result will be claimed.")}</Text><Text selectable style={styles.body}>{acknowledge.action.note}</Text><ConfirmationStatus confirmation={acknowledge} run={run} styles={styles} /><View style={styles.row}><Button label={t("Confirm acknowledgement")} kind="danger" styles={styles} disabled={pending || confirmationIsStale(acknowledge, run) || acknowledge.action.note !== note.trim()} onPress={() => { const action = confirmedRunAction(acknowledge, run); setAcknowledge(null); void onAction(action); }} /><Button label={t("Continue inspection / review again")} styles={styles} onPress={() => setAcknowledge(null)} /></View></View> : null}
    </View> : null}
    <Disclosure title={t("Attempt history: {id}", { id: instance.id })} summary={t("{attempts} exact attempts · {decisions} gate decisions", { attempts: attempts.length, decisions: instance.decisions.length })} styles={styles}>
      {!attempts.length && !instance.decisions.length ? <Text style={styles.muted}>{t("No attempt or decision recorded yet.")}</Text> : null}
      {attempts.map((attempt) => <View key={attempt.id} style={styles.listRow}>
        <Text style={styles.title}>{t("{state} · generation {generation} · {actor}", { state: stateText(attempt.state), generation: attempt.generation, actor: attempt.botId ? run.bots[attempt.botId]?.name ?? attempt.botId : t("Trusted script") })}</Text>
        <Text selectable style={styles.small}>{t("Attempt: {id}\nAgent/process identity: {agent}\nInitial message: {message}\nExact turn: {turn}\nReserved: {tokens} tokens, {cents} cents\nCreated: {created}\nStarted: {started}\nEnded: {ended}", { id: attempt.id, agent: attempt.agentId, message: attempt.messageId, turn: attempt.turnId ?? t("unknown / not recorded"), tokens: attempt.reservedTokens, cents: attempt.reservedCostCents, created: attempt.createdAt, started: attempt.startedAt ?? t("not recorded"), ended: attempt.endedAt ?? t("not confirmed") })}</Text>
        {attempt.terminationUnconfirmed ? <Text style={styles.warning}>{t("Termination remains unconfirmed.")}</Text> : null}
        {attempt.note ? <Text selectable style={styles.warning}>{serverText(attempt.note)}</Text> : null}{attempt.result !== null ? <Text selectable style={styles.body}>{attempt.result || t("(empty output)")}</Text> : null}
        {step.kind === "agent" ? <Button label={t("Open exact agent {id}", { id: attempt.agentId })} styles={styles} onPress={() => onOpenAgent(attempt.agentId)} /> : null}
      </View>)}
      {instance.decisions.map((decision, index) => <Text key={index} style={styles.body}>{t("Generation {generation}: {choice} at {at}", { generation: decision.generation, choice: decision.choice, at: decision.at })}</Text>)}
    </Disclosure>
  </View>;
}
