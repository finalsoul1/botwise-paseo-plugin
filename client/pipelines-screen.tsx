import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import type { PipelineDefinition, PipelineInputs, PipelineRun, PipelineStep } from "../shared/pipelines";
import { dateLocale, t } from "./i18n";
import { Button, Chip, Disclosure, errorText, Field, FormSelect, FormSwitch, type Styles, TextInput } from "./ui";
import { compileInputRows, compileStartInputs, compileStartRequest, inputRows, newPipelineDefinition, newPipelineStep, parseLines, removePipelineStep, reorderSteps, switchStepKind, validateEditorDefinition, type InputRow } from "./pipeline-editor-model";

export type PipelineBotChoice = { id: string; name: string };
export type PipelinesScreenProps = {
  definitions: PipelineDefinition[];
  bots: PipelineBotChoice[];
  onSave(definition: PipelineDefinition, options: { isNew: boolean }): Promise<unknown>;
  onStart(definitionId: string, inputs: PipelineInputs, expectedDefinitionRevision: number): Promise<PipelineRun | string | void>;
  onOpenRun(runId: string): void;
  styles: Styles;
  loading?: boolean;
  error?: string | null;
  onRefresh?(): void;
  onDirtyChange?(dirty: boolean): void;
};

export function PipelinesScreen({ definitions, bots, onSave, onStart, onOpenRun, styles, loading, error, onRefresh, onDirtyChange }: PipelinesScreenProps) {
  const [editing, setEditing] = useState<PipelineDefinition | null>(null);
  const [creating, setCreating] = useState(false);
  const [starting, setStarting] = useState<PipelineDefinition | null>(null);
  return <View style={styles.stack}>
    {error ? <View style={styles.banner}><Text accessibilityRole="alert" style={styles.danger}>{t("{error} Existing drafts are kept.", { error })}</Text>{onRefresh ? <Button label={t("Try loading again")} styles={styles} onPress={onRefresh} /> : null}</View> : null}
    {editing ? <PipelineEditor definition={editing} isNew={creating} bots={bots} styles={styles} onSave={onSave} onDirtyChange={onDirtyChange} onClose={() => { onDirtyChange?.(false); setEditing(null); }} /> : starting ? <PipelineStart definition={starting} styles={styles} onStart={onStart} onOpenRun={onOpenRun} onDirtyChange={onDirtyChange} onClose={() => { onDirtyChange?.(false); setStarting(null); }} /> : <>
      <View style={styles.spread}><Text accessibilityRole="header" style={[styles.heading, { fontSize: styles.font(22) }]}>{t("Workflows")}</Text><Button label={t("New workflow")} kind="primary" styles={styles} onPress={() => { setCreating(true); setEditing(newPipelineDefinition()); }} /></View>
      <Text style={styles.muted}>{t("Reusable steps, explicit decisions, and a separate history for every run.")}</Text>
      {loading ? <Text accessibilityLiveRegion="polite" style={styles.muted}>{t("Loading workflows…")}</Text> : null}
      {!loading && !error && !definitions.length ? <View style={styles.emptyState}><Text style={styles.section}>{t("Build your first workflow")}</Text><Text style={[styles.muted, { textAlign: "center", maxWidth: 420 }]}>{t("Add a bot task, a trusted script, or a decision. Connect steps when their results depend on each other.")}</Text></View> : null}
      {definitions.length ? <View style={styles.list}>{definitions.map((definition) => <View key={definition.id} style={styles.listRow}>
        <Text style={styles.section}>{definition.name}</Text>{definition.description ? <Text style={styles.muted}>{definition.description}</Text> : null}
        <Text style={styles.small}>{t(definition.steps.length === 1 ? "{count} step" : "{count} steps", { count: definition.steps.length })} · {t(definition.schedule ? definition.active ? "Schedule active" : "Schedule inactive" : "Manual starts")} · {t("revision {revision}", { revision: definition.revision })}</Text>
        <View style={styles.row}><Button label={t("Start {name}", { name: definition.name })} styles={styles} onPress={() => setStarting(definition)} /><Button label={t("Edit {name}", { name: definition.name })} kind="quiet" styles={styles} onPress={() => { setCreating(false); setEditing(definition); }} /></View>
      </View>)}</View> : null}
    </>}
  </View>;
}

function InputRows({ rows, onChange, styles, editable = true }: { rows: InputRow[]; onChange(rows: InputRow[]): void; styles: Styles; editable?: boolean }) {
  const update = (index: number, patch: Partial<InputRow>) => onChange(rows.map((row, at) => at === index ? { ...row, ...patch } : row));
  return <View style={styles.stack}>{rows.map((row, index) => <View key={index} style={styles.listRow}>
    {editable ? <Field label={t("Input name")} styles={styles} help={t("Lowercase letters, numbers, underscores or hyphens; start with a letter.")}><TextInput styles={styles} accessibilityLabel={t("Input {number} name", { number: index + 1 })} style={styles.input} value={row.name} autoCapitalize="none" onChangeText={(name) => update(index, { name })} /></Field> : <Text style={styles.title}>{row.required ? t("{name} (required)", { name: row.name }) : row.name}</Text>}
    {editable ? <FormSelect label={t("Type for input {number}", { number: index + 1 })} value={row.kind} options={[{ value: "text", label: t("Text") }, { value: "list", label: t("List of text") }]} onValueChange={(value) => update(index, { kind: value as InputRow["kind"] })} /> : null}
    <Field label={t(editable ? "Default value" : "Value for this run")} styles={styles} help={row.kind === "list" ? t("One item per line, at most 20. Empty lines are preserved as items.") : undefined}><TextInput styles={styles} accessibilityLabel={t("{name} value", { name: row.name || t("Input {number}", { number: index + 1 }) })} style={styles.input} multiline={row.kind === "list"} value={row.value} onChangeText={(value) => update(index, { value })} /></Field>
    {editable ? <><FormSwitch label={t("Require input {number}", { number: index + 1 })} value={row.required} onValueChange={(required) => update(index, { required })} /><Button label={t("Remove input {number}", { number: index + 1 })} kind="quiet" flush="start" styles={styles} onPress={() => onChange(rows.filter((_, at) => at !== index))} /></> : null}
  </View>)}{editable ? <Button label={t("Add input")} styles={styles} disabled={rows.length >= 20} hint={t("At most 20 inputs")} onPress={() => onChange([...rows, { name: "", kind: "text", value: "", required: false }])} /> : null}</View>;
}

function PipelineEditor({ definition, isNew, bots, styles, onSave, onClose, onDirtyChange }: { definition: PipelineDefinition; isNew: boolean; bots: PipelineBotChoice[]; styles: Styles; onSave: PipelinesScreenProps["onSave"]; onClose(): void; onDirtyChange?: PipelinesScreenProps["onDirtyChange"] }) {
  const [draft, setDraft] = useState(definition);
  const [rows, setRows] = useState(() => inputRows(definition));
  const [dirty, setDirty] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  const update = (patch: Partial<PipelineDefinition>) => { setDraft((current) => ({ ...current, ...patch })); setDirty(true); };
  const updateStep = (index: number, step: PipelineStep) => update({ steps: draft.steps.map((current, at) => at === index ? step : current) });
  let valid: PipelineDefinition | null = null;
  let problem: string | null = null;
  try { valid = validateEditorDefinition({ ...draft, ...compileInputRows(rows) }, bots.map((bot) => bot.id)); } catch (cause) { problem = errorText(cause); }
  const save = async () => {
    if (!valid) return;
    setPending(true); setError(null);
    try { await onSave(valid, { isNew }); onClose(); } catch (cause) { setError(errorText(cause)); } finally { setPending(false); }
  };
  return <View style={styles.stack}>
    <Text accessibilityRole="header" style={styles.heading}>{isNew ? t("New workflow") : t("Edit {name}", { name: definition.name })}</Text>
    <Field label={t("Name")} styles={styles}><TextInput styles={styles} accessibilityLabel={t("Workflow name")} style={styles.input} value={draft.name} maxLength={120} onChangeText={(name) => update({ name })} /></Field>
    <Field label={t("Working folder")} styles={styles} help={t("Absolute path on this host. Worktrees do not sandbox a bot or script.")}><TextInput styles={styles} accessibilityLabel={t("Workflow working folder")} style={styles.input} autoCapitalize="none" autoCorrect={false} value={draft.cwd} onChangeText={(cwd) => update({ cwd })} /></Field>
    <Field label={t("Description")} styles={styles}><TextInput styles={styles} accessibilityLabel={t("Workflow description")} style={styles.input} multiline value={draft.description} maxLength={4_000} onChangeText={(description) => update({ description })} /></Field>
    <Disclosure title={t("Inputs")} summary={t("{count} named values; lists can fan out a step", { count: rows.length })} styles={styles} initiallyOpen={rows.length > 0}><InputRows rows={rows} onChange={(next) => { setRows(next); setDirty(true); }} styles={styles} /></Disclosure>
    <Text accessibilityRole="header" style={styles.section}>{t("Steps")}</Text>
    {!draft.steps.length ? <Text style={styles.muted}>{t("Add a step. Steps without prerequisites can run in parallel within admission limits.")}</Text> : null}
    {draft.steps.map((step, index) => <Disclosure key={step.id} title={`${index + 1}. ${step.title}`} summary={`${t(step.kind)} · ${step.needs.length ? t("after {steps}", { steps: step.needs.join(", ") }) : t("no prerequisites")}${step.mapInput ? ` · ${t("each {input}", { input: step.mapInput })}` : ""}`} styles={styles} initiallyOpen={index === draft.steps.length - 1}>
      <StepEditor step={step} steps={draft.steps} bots={bots} lists={rows.filter((row) => row.kind === "list").map((row) => row.name)} styles={styles} onChange={(next) => updateStep(index, next)} />
      <View style={styles.row}><Button label={t("Move {name} up", { name: step.title })} styles={styles} disabled={index === 0} onPress={() => update({ steps: reorderSteps(draft.steps, index, -1) })} /><Button label={t("Move {name} down", { name: step.title })} styles={styles} disabled={index === draft.steps.length - 1} onPress={() => update({ steps: reorderSteps(draft.steps, index, 1) })} /><Button label={t("Remove {name}", { name: step.title })} kind="quiet" styles={styles} onPress={() => update({ steps: removePipelineStep(draft.steps, step.id) })} /></View>
    </Disclosure>)}
    <Button label={t("Add step")} styles={styles} disabled={draft.steps.length >= 40} hint={t("At most 40 steps")} onPress={() => { let number = draft.steps.length + 1; while (draft.steps.some((step) => step.id === `step_${number}`)) number++; update({ steps: [...draft.steps, newPipelineStep(`step_${number}`)] }); }} />
    <Disclosure title={t("Schedule")} summary={t(draft.schedule ? draft.active ? "Scheduled starts active" : "Schedule saved, inactive" : "Manual starts only")} styles={styles}>
      <FormSelect label={t("Schedule")} value={draft.schedule?.kind ?? "manual"} options={[{ value: "manual", label: t("Manual only") }, ...["hourly", "daily", "weekdays", "weekly", "cron"].map((value) => ({ value, label: t(value === "cron" ? "Custom cron" : value) }))]} onValueChange={(kind) => update({ schedule: kind === "manual" ? null : { time: "09:00", day: 1, cron: "0 9 * * 1-5", ...draft.schedule, kind: kind as NonNullable<PipelineDefinition["schedule"]>["kind"] }, active: false })} />
      {draft.schedule ? <>
        <TextField label={t(draft.schedule.kind === "hourly" ? "Time (00:MM, minute past hour)" : "Time (HH:MM, 24-hour)")} value={draft.schedule.time} styles={styles} onChange={(time) => update({ schedule: { ...draft.schedule!, time } })} />
        {draft.schedule.kind === "weekly" ? <FormSelect label={t("Weekday")} value={String(draft.schedule.day)} options={["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((label, index) => ({ label: t(label), value: String(index) }))} onValueChange={(day) => update({ schedule: { ...draft.schedule!, day: Number(day) } })} /> : null}
        {draft.schedule.kind === "cron" ? <TextField label={t("Five-field cron")} value={draft.schedule.cron} styles={styles} onChange={(cron) => update({ schedule: { ...draft.schedule!, cron } })} /> : null}
        <TextField label={t("Timezone (IANA name; blank uses host)")} value={draft.schedule.timezone ?? ""} styles={styles} onChange={(timezone) => { const schedule = { ...draft.schedule! }; if (timezone) schedule.timezone = timezone; else delete schedule.timezone; update({ schedule }); }} />
        <FormSwitch label={t("Enable scheduled starts using saved input defaults")} value={draft.active} onValueChange={(active) => update({ active })} />
      </> : null}
    </Disclosure>
    <Disclosure title={t("Admission limits and rework")} summary={t("Reserved quotas, concurrency, attempts, and maximum reset cycles")} styles={styles}>
      <Text style={styles.warning}>{t("Reservations control admission, not provider billing. Actual usage may be unknown and can exceed estimates. These are not hard billing caps.")}</Text>
      {([['maxConcurrent', 'Concurrent attempts', 8], ['maxAttempts', 'Total attempts', 200], ['reservedTokens', 'Reserved token quota', 10_000_000], ['reservedCostCents', 'Reserved cost quota (cents)', 1_000_000]] as const).map(([key, label, max]) => <NumberField key={key} label={t(label)} value={draft.budget[key]} max={max} styles={styles} onChange={(value) => update({ budget: { ...draft.budget, [key]: value } })} />)}
      <NumberField label={t("Maximum rework cycles")} value={draft.maxCycles} max={10} styles={styles} onChange={(maxCycles) => update({ maxCycles })} />
    </Disclosure>
    {problem ? <Text accessibilityRole="alert" style={styles.warning}>{problem}</Text> : null}{error ? <Text accessibilityRole="alert" style={styles.danger}>{t("{error} Your draft is kept. Reload the saved definition separately if its revision changed.", { error })}</Text> : null}
    <View style={styles.row}><Button label={t(pending ? "Saving…" : "Save workflow")} kind="primary" styles={styles} disabled={pending || !valid} hint={problem ?? undefined} onPress={() => void save()} /><Button label={t("Close editor")} kind="quiet" styles={styles} disabled={pending} onPress={() => dirty ? setDiscard(true) : onClose()} /></View>
    {discard ? <View style={styles.banner}><Text style={styles.warning}>{t("Discard unsaved workflow changes?")}</Text><View style={styles.row}><Button label={t("Discard changes")} kind="danger" styles={styles} onPress={onClose} /><Button label={t("Keep editing")} styles={styles} onPress={() => setDiscard(false)} /></View></View> : null}
  </View>;
}

function TextField({ label, value, onChange, styles, multiline = false }: { label: string; value: string; onChange(value: string): void; styles: Styles; multiline?: boolean }) {
  return <Field label={label} styles={styles}><TextInput styles={styles} accessibilityLabel={label} style={styles.input} autoCapitalize="none" autoCorrect={false} value={value} multiline={multiline} onChangeText={onChange} /></Field>;
}
function NumberField({ label, value, max, onChange, styles }: { label: string; value: number; max: number; onChange(value: number): void; styles: Styles }) {
  return <Field label={label} styles={styles} help={t("Whole number from 1 to {max}.", { max: max.toLocaleString(dateLocale()) })}><TextInput styles={styles} accessibilityLabel={label} style={styles.input} value={Number.isNaN(value) ? "" : String(value)} keyboardType="number-pad" onChangeText={(text) => onChange(text === "" ? NaN : Number(text))} /></Field>;
}

function StepEditor({ step, steps, lists, bots, styles, onChange }: { step: PipelineStep; steps: PipelineStep[]; lists: string[]; bots: PipelineBotChoice[]; styles: Styles; onChange(step: PipelineStep): void }) {
  const update = (patch: Partial<PipelineStep>) => onChange({ ...step, ...patch });
  const [args, setArgs] = useState(step.args.join("\n"));
  const [choices, setChoices] = useState(step.choices.join("\n"));
  return <View style={styles.stack}>
    <Text style={styles.small}>{t("Step ID: {id}", { id: step.id })}</Text>
    <TextField label={t("Step title")} value={step.title} onChange={(title) => update({ title })} styles={styles} />
    <FormSelect label={t("Step kind")} value={step.kind} options={[{ value: "agent", label: t("Bot task") }, { value: "script", label: t("Trusted script") }, { value: "gate", label: t("Owner decision") }]} onValueChange={(kind) => { const next = switchStepKind(step, kind as PipelineStep["kind"]); setArgs(next.args.join("\n")); setChoices(next.choices.join("\n")); onChange(next); }} />
    <Disclosure title={t("Prerequisites and fan-out")} summary={`${t("{count} prerequisites", { count: step.needs.length })} · ${t(step.condition)} · ${step.mapInput ? t("each {input}", { input: step.mapInput }) : t("one instance")}`} styles={styles}>
    <Field label={t("Prerequisites")} styles={styles} help={t("Select steps whose current results this step needs. All mapped instances must finish; unknown execution never counts as ended.")}><View style={styles.row}>{steps.filter((other) => other.id !== step.id).map((other) => <Chip key={other.id} label={other.title} on={step.needs.includes(other.id)} styles={styles} onPress={() => update({ needs: step.needs.includes(other.id) ? step.needs.filter((id) => id !== other.id) : [...step.needs, other.id] })} />)}</View></Field>
    <FormSelect label={t("Prerequisite outcome")} value={step.condition} options={[{ value: "success", label: t("Every prerequisite succeeded") }, { value: "ended", label: t("Every prerequisite ended, even if failed or skipped") }]} onValueChange={(condition) => update({ condition: condition as PipelineStep["condition"] })} />
    <FormSelect label={t("Fan out")} value={step.mapInput ?? ""} options={[{ value: "", label: t("One instance") }, ...[...new Set([...lists, ...(step.mapInput ? [step.mapInput] : [])])].map((value) => ({ value, label: t("One instance per {input} item", { input: value }) }))]} onValueChange={(mapInput) => update({ mapInput: mapInput || null })} />
    </Disclosure>
    {step.kind === "agent" ? <>
      <TextField label={t("Task for this bot")} value={step.task} onChange={(task) => update({ task })} styles={styles} multiline />
      <Text style={styles.small}>{t("Inputs and predecessor reports arrive as data, without text substitution. Provider permissions still apply.")}</Text>
      <FormSelect label={t("Primary bot")} value={step.botIds[0] ?? ""} options={[{ value: "", label: t("Choose bot") }, ...bots.map((bot) => ({ value: bot.id, label: bot.name })), ...step.botIds.filter((id) => !bots.some((bot) => bot.id === id)).map((id) => ({ value: id, label: t("{name} (unavailable)", { name: id }) }))]} onValueChange={(id) => update({ botIds: id ? [id, ...step.botIds.slice(1).filter((value) => value !== id)] : [] })} />
      <Disclosure title={t("Fallback bots and worktree")} summary={t(step.worktree ? "{count} ordered fallbacks · worktree on" : "{count} ordered fallbacks · worktree off", { count: Math.max(0, step.botIds.length - 1) })} styles={styles}>
      {step.botIds.slice(1).map((id, index) => <View key={id} style={styles.row}><Text style={styles.body}>{index + 1}. {bots.find((bot) => bot.id === id)?.name ?? t("{name} (unavailable)", { name: id })}</Text><Button label={t("Move fallback {number} up", { number: index + 1 })} styles={styles} disabled={index === 0} onPress={() => update({ botIds: [step.botIds[0], ...reorderSteps(step.botIds.slice(1), index, -1)] })} /><Button label={t("Move fallback {number} down", { number: index + 1 })} styles={styles} disabled={index === step.botIds.length - 2} onPress={() => update({ botIds: [step.botIds[0], ...reorderSteps(step.botIds.slice(1), index, 1)] })} /><Button label={t("Remove fallback {number}", { number: index + 1 })} kind="quiet" styles={styles} onPress={() => update({ botIds: step.botIds.filter((value) => value !== id) })} /></View>)}
      <FormSelect label={t("Add ordered fallback bot")} value="" options={[{ value: "", label: t("Choose fallback (optional)") }, ...bots.filter((bot) => !step.botIds.includes(bot.id)).map((bot) => ({ value: bot.id, label: bot.name }))]} onValueChange={(id) => { if (id && step.botIds.length && step.botIds.length < 8) update({ botIds: [...step.botIds, id] }); }} />
      <Text style={styles.small}>{t("Up to seven fallback bots. A confirmed failed attempt requires your explicit retry before the next bot is used. Unknown attempts cannot retry.")}</Text>
      <FormSwitch label={t("Use a fresh worktree for each writable attempt")} value={step.worktree} onValueChange={(worktree) => update({ worktree })} />
      <Text style={styles.small}>{t("Without a worktree, only Claude read-only plan mode is supported; saved permission-relaxing options are not inherited. Other providers require a worktree. Worktrees do not provide a sandbox.")}</Text>
      </Disclosure>
    </> : step.kind === "script" ? <>
      <TextField label={t("Absolute executable path")} value={step.executable ?? ""} onChange={(executable) => update({ executable: executable || null, scriptAllowed: false })} styles={styles} />
      <TextField label={t("Arguments (one per line)")} value={args} onChange={(value) => { setArgs(value); update({ args: parseLines(value), scriptAllowed: false }); }} styles={styles} multiline />
      <Text style={styles.warning}>{t("Trusted scripts run with this host user's authority, not in a sandbox. No shell interpolation is used. Inputs and previous results are JSON on stdin, never arguments.")}</Text>
      <Text style={styles.small}>{t("Scripts require a macOS or Linux host with process-group support. Descendant cleanup that cannot be confirmed remains unknown.")}</Text>
      <FormSwitch label={t("I authorize this executable and these arguments")} value={step.scriptAllowed} onValueChange={(scriptAllowed) => update({ scriptAllowed })} />
    </> : <>
      <TextField label={t("Decision question")} value={step.question} onChange={(question) => update({ question })} styles={styles} multiline />
      <TextField label={t("Choices (one per line, 2 to 10)")} value={choices} onChange={(value) => { setChoices(value); update({ choices: parseLines(value) }); }} styles={styles} multiline />
      <FormSelect label={t("Choice that means success")} value={step.successChoice ?? ""} options={[{ value: "", label: t("Choose successful outcome") }, ...step.choices.map((value) => ({ value, label: value }))]} onValueChange={(successChoice) => update({ successChoice: successChoice || null })} />
      <Text style={styles.small}>{t("Other choices fail the gate. Only you can decide, after inspecting predecessor results.")}</Text>
    </>}
    <Disclosure title={t("Attempt limits")} summary={t("{seconds} seconds · {tokens} tokens · {cents} cents reserved", { seconds: step.timeoutSeconds, tokens: step.reserveTokens, cents: step.reserveCostCents })} styles={styles}>
      <NumberField label={t("Timeout (seconds)")} value={step.timeoutSeconds} max={3_600} onChange={(timeoutSeconds) => update({ timeoutSeconds })} styles={styles} />
      <NumberField label={t("Token estimate per attempt")} value={step.reserveTokens} max={10_000_000} onChange={(reserveTokens) => update({ reserveTokens })} styles={styles} />
      <NumberField label={t("Cost estimate per attempt (cents)")} value={step.reserveCostCents} max={1_000_000} onChange={(reserveCostCents) => update({ reserveCostCents })} styles={styles} />
    </Disclosure>
  </View>;
}

function PipelineStart({ definition, styles, onStart, onOpenRun, onClose, onDirtyChange }: { definition: PipelineDefinition; styles: Styles; onStart: PipelinesScreenProps["onStart"]; onOpenRun(runId: string): void; onClose(): void; onDirtyChange?: PipelinesScreenProps["onDirtyChange"] }) {
  const [rows, setRows] = useState(() => inputRows(definition));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [discard, setDiscard] = useState(false);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  let inputs: PipelineInputs | null = null;
  let problem: string | null = null;
  try { inputs = compileStartInputs(definition, compileInputRows(rows).inputs); } catch (cause) { problem = errorText(cause); }
  const start = async () => {
    if (!inputs) return;
    setPending(true); setError(null);
    try { const request = compileStartRequest(definition, inputs); const run = await onStart(request.definitionId, request.inputs, request.expectedDefinitionRevision); if (run) onOpenRun(typeof run === "string" ? run : run.id); onClose(); } catch (cause) { setError(errorText(cause)); } finally { setPending(false); }
  };
  return <View style={styles.stack}><Text style={styles.heading}>{t("Start {name}", { name: definition.name })}</Text><Text style={styles.muted}>{t("Reviewing workflow revision {revision}. Defaults are prefilled. Changes apply only to this run; the saved workflow is unchanged. If this definition changes, close and reopen this form to review the new revision.", { revision: definition.revision })}</Text>
    <InputRows rows={rows} editable={false} styles={styles} onChange={(next) => { setRows(next); setDirty(true); }} />
    <Text style={styles.warning}>{t("Admission reserves estimates, not a hard billing cap. Trusted scripts have this host user's authority.")}</Text>
    {problem ? <Text accessibilityRole="alert" style={styles.warning}>{problem}</Text> : null}{error ? <Text accessibilityRole="alert" style={styles.danger}>{error}</Text> : null}
    <View style={styles.row}><Button label={t(pending ? "Starting…" : "Start run")} kind="primary" styles={styles} disabled={pending || !inputs} hint={problem ?? undefined} onPress={() => void start()} /><Button label={t("Back to workflows")} kind="quiet" styles={styles} disabled={pending} onPress={() => dirty ? setDiscard(true) : onClose()} /></View>
    {discard ? <View style={styles.banner}><Text style={styles.warning}>{t("Discard run input changes?")}</Text><View style={styles.row}><Button label={t("Discard input changes")} kind="danger" styles={styles} onPress={onClose} /><Button label={t("Keep inputs")} styles={styles} onPress={() => setDiscard(false)} /></View></View> : null}
  </View>;
}
