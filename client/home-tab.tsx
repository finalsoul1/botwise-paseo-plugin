import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { automationActionRpc, type AutomationView, type Conversation, homeChatRpc, homeHandoffAcknowledgeRpc, LOOK_AROUND_LABELS, lookNowRpc, patchBotRpc, suggestionActionRpc, TIDY_UP_LABELS } from "../shared/bots";
import type { HomeData } from "../shared/bots";
import { isOpen, type Item, type ItemStatus, STATUS_NAMES, type Suggestion } from "../shared/items";
import { StatusIcon } from "./avatar";
import { AutomationEditor } from "./automation-editor";
import { AutomationRuns, runLabel } from "./automation-runs";
import { uncertainAutomationCount } from "./bot-navigation";
import { dateLocale, serverText, t } from "./i18n";
import { NeedsYouCard } from "./needs-you";
import { automationWhen } from "./schedule-text";
import { StatusIndicator } from "./status-indicator";
import { hasStatusMark, outcomeState } from "./status-model";
import { Button, Disclosure, errorText, FixedIcon, relativeTime, SectionHeader, type Styles, TextInput, Tip } from "./ui";

const NEEDS_YOU_CAP = 5;
const CLOSED_SHOWN = 3;

function when(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const time = date.toLocaleTimeString(dateLocale(), { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === today.toDateString()) return t("Today {time}", { time });
  if (date.toDateString() === tomorrow.toDateString()) return t("Tomorrow {time}", { time });
  return `${date.toLocaleDateString(dateLocale(), { weekday: "short" })} ${time}`;
}

// A collapsible group with a title, count and chevron.
function Group({ title, count, styles, children, open: initial = true, trailing }: { title: string; count: number; styles: Styles; children: ReactNode; open?: boolean; trailing?: ReactNode }) {
  const [open, setOpen] = useState(initial);
  const c = styles.colors;
  return (
    <View>
      <View style={styles.spread}>
        <Tip styles={styles} tooltip={t(open ? "Hide {title} · {count}" : "Show {title} · {count}", { title: title.toLowerCase(), count })} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${title}, ${count}`} onPress={() => setOpen(!open)} style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: styles.compact ? 40 : 32, paddingHorizontal: 4, marginLeft: -4, borderRadius: 6, flexShrink: 1, minWidth: 0 }}>
          <FixedIcon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={c.foregroundMuted} />
          <Text style={[styles.groupTitle, { flexShrink: 1 }]} numberOfLines={1}>
            {title}
          </Text>
          <Text style={[styles.small, { flexShrink: 0 }]}>{count}</Text>
        </Tip>
        {trailing}
      </View>
      {open ? <View>{children}</View> : null}
    </View>
  );
}

export function ItemRow({ item, styles, onOpen, stale }: { item: Item; styles: Styles; onOpen(): void; stale: boolean }) {
  const ask = item.questions.find((question) => question.answer === null)?.text;
  const sub = item.status === "waiting" && item.wait ? serverText(item.wait) : item.status === "needs_you" && ask ? serverText(ask) : stale ? t("Stale: no activity lately") : item.closeNote && !isOpen(item.status) ? serverText(item.closeNote) : null;
  return (
    <Tip styles={styles} tooltip={`#${item.number} ${item.title} · ${t(STATUS_NAMES[item.status])}${sub ? ` · ${sub}` : ""}`} accessibilityRole="button" accessibilityLabel={t("Item {number}, {title}, {status}", { number: item.number, title: item.title, status: t(STATUS_NAMES[item.status]) })} onPress={onOpen} style={styles.itemRow}>
      <View style={{ width: 18, alignItems: "center", paddingTop: 3 }}>
        <StatusIcon status={item.status} styles={styles} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={styles.title} numberOfLines={styles.compact ? 2 : 1}>
          <Text style={styles.number}>#{item.number} </Text>
          {item.title}
        </Text>
        {sub ? (
          <Text style={[styles.small, item.status === "needs_you" ? { color: styles.colors.statusWarning } : null]} numberOfLines={styles.compact ? 2 : 1}>
            {sub}
          </Text>
        ) : null}
      </View>
      <Text style={[styles.small, { flexShrink: 0 }]}>{relativeTime(item.updatedAt)}</Text>
    </Tip>
  );
}

function SuggestionRow({ suggestion, botId, styles, navigation, compact }: { suggestion: Suggestion; botId: string; styles: Styles; navigation: PluginScreenProps["navigation"]; compact: boolean }) {
  const act = useRpc(suggestionActionRpc);
  const queryClient = useQueryClient();
  const run = useMutation({
    mutationFn: (action: "start" | "dismiss") => act({ botId, id: suggestion.id, action }),
    onSuccess: async ({ agentId }) => {
      await queryClient.invalidateQueries({ queryKey: ["bots"] });
      if (agentId && navigation) navigation.openAgent({ agentId });
    },
  });
  const actions = (
    <View style={styles.row}>
      <Button kind="secondary" size="small" label={t(run.isPending && run.variables === "start" ? "Starting…" : "Start")} tooltip={t("Start a chat that does this")} disabled={run.isPending} styles={styles} onPress={() => run.mutate("start")} />
      <Button kind="quiet" size="small" label={t("Dismiss")} tooltip={t("Remove this suggestion")} disabled={run.isPending} styles={styles} onPress={() => run.mutate("dismiss")} />
    </View>
  );
  return (
    <View style={[styles.card, { flexDirection: "row", alignItems: "flex-start", gap: 10, marginBottom: 8 }]}>
      <View style={{ width: 18, alignItems: "center", paddingTop: 3 }}>
        <Icon name="Lightbulb" size={14} color={styles.colors.accent} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={styles.title}>{suggestion.title}</Text>
        <Text style={styles.small}>{suggestion.why}</Text>
        {run.error ? <Text style={styles.danger}>{errorText(run.error)}</Text> : null}
        {compact ? <View style={{ marginTop: 6 }}>{actions}</View> : null}
      </View>
      {compact ? null : actions}
    </View>
  );
}

function AutomationRow({ automation, botId, styles, onEdit, editDisabled, compact, navigation }: { automation: AutomationView; botId: string; styles: Styles; onEdit(): void; editDisabled: boolean; compact: boolean; navigation: PluginScreenProps["navigation"] }) {
  const act = useRpc(automationActionRpc);
  const queryClient = useQueryClient();
  const run = useMutation({ mutationFn: (action: "pause" | "resume" | "run") => act({ botId, id: automation.id, action }), onSettled: () => void queryClient.invalidateQueries({ queryKey: ["bots"] }) });
  const last = automation.runs[0];
  const c = styles.colors;
  const actions = (
    <View style={styles.row}>
      <Button kind="quiet" size="small" label={t(automation.active ? "Pause" : "Resume")} tooltip={t(automation.active ? "Stop running on schedule" : "Run on schedule again")} disabled={run.isPending} styles={styles} flush={compact ? "start" : undefined} onPress={() => run.mutate(automation.active ? "pause" : "resume")} />
      <Button kind="quiet" size="small" label={t(run.isPending && run.variables === "run" ? "Starting…" : "Run now")} tooltip={t("Run once now; the schedule stays as it is")} disabled={run.isPending} styles={styles} onPress={() => run.mutate("run")} />
    </View>
  );
  return (
    <View style={[styles.card, { flexDirection: "row", alignItems: "flex-start", gap: 10 }]}>
      <View style={{ width: 18, alignItems: "center", paddingTop: 3 }}>
        {last?.outcome && hasStatusMark(outcomeState(last.outcome)) ? <StatusIndicator state={outcomeState(last.outcome)} colors={c} size={14} label={t(last.outcome.replace(/_/g, " "))} /> : <Icon name="CalendarClock" size={14} color={automation.active ? c.foreground : c.foregroundMuted} />}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
      <Tip styles={styles} tooltip={editDisabled ? t("Save or cancel the open draft before editing another automation") : t("Edit {name}: schedule, prompt and where it runs", { name: automation.name })} accessibilityRole="button" accessibilityLabel={t("Edit {name}", { name: automation.name })} accessibilityState={{ disabled: editDisabled }} disabled={editDisabled} onPress={onEdit} style={{ gap: 2, borderRadius: 6, marginHorizontal: -4, paddingHorizontal: 4 }}>
        <Text style={[styles.title, !automation.active && { color: c.foregroundMuted }]} numberOfLines={1}>
          {automation.name}
        </Text>
        <Text style={styles.small} numberOfLines={2}>
          {automationWhen(automation)}
          {automation.active ? (automation.next ? ` · ${t("next {time}", { time: when(automation.next) })}` : "") : ` · ${t("Paused")}`}
          {automation.schedule.timezone ? ` · ${automation.schedule.timezone}` : ""}
        </Text>
        {last ? <Text style={styles.small} numberOfLines={2}>{t("last {label} {time}", { label: runLabel(last), time: relativeTime(last.at) })}</Text> : null}
       </Tip>
        {uncertainAutomationCount([automation]) ? <Text style={styles.warning}>{t("Unresolved uncertainty in saved runs. Open Runs to inspect.")}</Text> : null}
         {last?.note && (last.status === "failed" || last.delivery === "failed" || last.delivery === "uncertain") ? <Text style={styles.danger} numberOfLines={2}>{serverText(last.note)}</Text> : null}
         {run.error ? <Text style={styles.danger}>{errorText(run.error)}</Text> : null}
         <AutomationRuns botId={botId} automation={automation} styles={styles} navigation={navigation} />
        {compact ? <View style={{ marginTop: 4 }}>{actions}</View> : null}
      </View>
      {compact ? null : actions}
    </View>
  );
}

export function HomeTab({ data, view = "work", styles, navigation, openItem, openSection, openAutomations, compact }: { data: HomeData; view?: "work" | "automations"; styles: Styles; navigation: PluginScreenProps["navigation"]; openItem(number: number): void; openSection(section: "look" | "tidy"): void; openAutomations(): void; compact: boolean }) {
  const { bot, items, conversations } = data;
  const acknowledgeHome = useRpc(homeHandoffAcknowledgeRpc);
  const homeCache = useQueryClient();
  const [homeNote, setHomeNote] = useState("");
  useEffect(() => { setHomeNote(""); }, [bot.homeCreation?.agentId, bot.homeCreation?.at]);
  const homeAcknowledgement = useMutation({ mutationFn: () => acknowledgeHome({ botId: bot.id, agentId: bot.homeCreation!.agentId, at: bot.homeCreation!.at, note: homeNote }), onSuccess: async () => { setHomeNote(""); await homeCache.invalidateQueries({ queryKey: ["bots"] }); }, retry: false });
  const [showAllNeeds, setShowAllNeeds] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const [editing, setEditing] = useState<AutomationView | "new" | null>(null);
  const lookNow = useRpc(lookNowRpc);
  const homeChat = useRpc(homeChatRpc);
  const queryClient = useQueryClient();
  const look = useMutation({ mutationFn: () => lookNow({ botId: bot.id }), onSettled: () => void queryClient.invalidateQueries({ queryKey: ["bots"] }) });
  const sayHi = useMutation({ mutationFn: () => homeChat({ botId: bot.id }), onSuccess: ({ agentId }) => navigation?.openAgent({ agentId }) });
  const patchBot = useRpc(patchBotRpc);
  const resume = useMutation({ mutationFn: () => patchBot({ botId: bot.id, patch: { enabled: true } }), onSettled: () => void queryClient.invalidateQueries({ queryKey: ["bots"] }) });
  const stale = new Set(data.stale);
  const by = (status: ItemStatus) => items.filter((item) => item.status === status).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const closed = items.filter((item) => !isOpen(item.status)).sort((a, b) => (b.closedAt ?? "").localeCompare(a.closedAt ?? ""));
  // Approvals first and never hidden, then items that need the owner, five shown.
  const approvals: Conversation[] = conversations.filter((conversation) => conversation.needsYou && !conversation.archived);
  const needs = by("needs_you");
  const needsCount = approvals.length + needs.length;
  const needsShown = showAllNeeds ? needs : needs.slice(0, Math.max(0, NEEDS_YOU_CAP - approvals.length));
  const open = (number: number) => () => openItem(number);
  const row = (item: Item) => <ItemRow key={item.number} item={item} styles={styles} onOpen={open(item.number)} stale={stale.has(item.number)} />;
  const empty = items.length === 0 && approvals.length === 0;
  const uncertain = uncertainAutomationCount(data.automations);

  return (
    <View style={{ gap: 20 }}>
      {bot.homeCreation ? <View style={styles.panel}>
        <Text style={styles.section}>{t("Home handoff uncertain")}</Text>
        <Text style={styles.body}>{t("The initial prompt may already have run. New Home prompts are blocked until you inspect this exact chat and acknowledge the uncertainty. Nothing is replayed.")}</Text>
        <Text selectable style={styles.small}>{bot.homeCreation.agentId}</Text>
        {navigation ? <Button label={t("Inspect recorded Home agent")} kind="quiet" styles={styles} onPress={() => navigation.openAgent({ agentId: bot.homeCreation!.agentId })} /> : null}
        {bot.homeCreation.state === "unknown" ? <>
          <TextInput styles={styles} accessibilityLabel={t("Reason for acknowledging uncertain Home handoff")} style={styles.input} value={homeNote} onChangeText={setHomeNote} maxLength={2_000} />
          <Button label={t("Acknowledge uncertainty; allow future prompts")} styles={styles} disabled={!homeNote.trim() || homeAcknowledgement.isPending} onPress={() => homeAcknowledgement.mutate()} />
        </> : null}
        {homeAcknowledgement.error ? <Text accessibilityRole="alert" style={styles.danger}>{errorText(homeAcknowledgement.error)}</Text> : null}
      </View> : null}
      {!bot.enabled ? (
        <View style={[styles.banner, styles.spread]}>
          <View style={{ flexShrink: 1, gap: 2 }}>
            <Text style={styles.body}>{t("Paused. Nothing runs for you until you turn it back on.")}</Text>
            {resume.error ? <Text style={styles.danger}>{errorText(resume.error)}</Text> : null}
          </View>
          <Button kind="primary" size="small" label={t(resume.isPending ? "Resuming…" : "Resume")} tooltip={t("Turn the bot back on: automations, look around and new chats run again")} disabled={resume.isPending} styles={styles} center onPress={() => resume.mutate()} />
        </View>
      ) : null}
      {uncertain ? <View style={styles.banner}>
        <Text accessibilityRole="alert" style={styles.warning}>{t(uncertain === 1 ? "{count} automation has unresolved execution or delivery uncertainty. Nothing is automatically replayed." : "{count} automations have unresolved execution or delivery uncertainty. Nothing is automatically replayed.", { count: uncertain })}</Text>
        {view === "work" ? <Button kind="quiet" label={t("Review automation runs")} styles={styles} onPress={openAutomations} /> : <Text style={styles.small}>{t("Open Runs under the affected automation to inspect its recorded attempts.")}</Text>}
      </View> : null}

      <View style={view === "work" ? { gap: 20 } : { display: "none" }}>
      {empty ? (
        <View style={styles.emptyState}>
          <Text style={styles.section}>{t("No items yet")}</Text>
          <Text style={[styles.muted, { textAlign: "center", maxWidth: 420 }]}>
            {t("{name} keeps one item for each thing it does for you, and asks here when it needs a decision. Tell it what to work on.", { name: bot.name })}
          </Text>
          {navigation ? <Button kind="primary" icon="MessageSquare" label={sayHi.isPending ? t("Opening…") : t("Say hi to {name}", { name: bot.name })} disabled={sayHi.isPending || !bot.enabled} styles={styles} onPress={() => sayHi.mutate()} /> : null}
          {sayHi.error ? <Text style={styles.danger}>{errorText(sayHi.error)}</Text> : null}
        </View>
      ) : (
        <View style={{ gap: 20 }}>
          <View style={{ gap: 8 }}>
            <SectionHeader title={t("Needs you")} count={needsCount} icon="Hand" styles={styles} />
            {needsCount === 0 ? (
              <View style={[styles.card, { flexDirection: "row", alignItems: "center", gap: 10 }]}>
                <FixedIcon name="CircleCheck" size={16} color={styles.colors.statusSuccess} />
                <Text style={styles.muted}>{t("Nothing needs you. {name} will ask here when it does.", { name: bot.name })}</Text>
              </View>
            ) : null}
            {approvals.map((conversation) => (
              <NeedsYouCard key={conversation.agentId} item={{ botId: bot.id, botName: bot.name, conversation }} styles={styles} navigation={navigation} showBot={false} />
            ))}
            {needsShown.length ? <View style={[styles.card, { padding: 4, gap: 0, borderColor: styles.colors.statusWarning }]}>{needsShown.map(row)}</View> : null}
            {needs.length > needsShown.length ? (
              <Tip styles={styles} accessibilityRole="button" accessibilityLabel={t("Show {count} more items that need you", { count: needs.length - needsShown.length })} onPress={() => setShowAllNeeds(true)} style={styles.moreRow}>
                <Text style={styles.link}>{t("Show {count} more", { count: needs.length - needsShown.length })}</Text>
              </Tip>
            ) : null}
          </View>
          <View style={{ flexDirection: compact ? "column" : "row", gap: 12, alignItems: "flex-start" }}>
            {([["working", "In progress", "Activity"], ["waiting", "Waiting", "Hourglass"], ["planned", "Planned", "ListTodo"]] as const).map(([status, title, icon]) => (
              <View key={status} style={[styles.card, { flex: compact ? undefined : 1, width: compact ? "100%" : undefined, minWidth: 0, padding: 8, gap: 4 }]}>
                <View style={{ paddingHorizontal: 6, paddingTop: 4 }}><SectionHeader title={t(title)} count={by(status).length} icon={icon} styles={styles} /></View>
                {by(status).length ? by(status).map(row) : <Text style={[styles.small, { paddingHorizontal: 6, paddingVertical: 8 }]}>{t(status === "working" ? "Nothing in progress." : status === "waiting" ? "Nothing waiting on others." : "Nothing planned.")}</Text>}
              </View>
            ))}
          </View>
          {closed.length ? (
            <Group title={t("Closed")} count={closed.length} styles={styles} open={false}>
              {(showClosed ? closed : closed.slice(0, CLOSED_SHOWN)).map(row)}
              {closed.length > CLOSED_SHOWN && !showClosed ? (
                <Tip styles={styles} accessibilityRole="button" accessibilityLabel={t("Show {count} more closed items", { count: closed.length - CLOSED_SHOWN })} onPress={() => setShowClosed(true)} style={styles.moreRow}>
                  <Text style={styles.link}>{t("Show {count} more", { count: closed.length - CLOSED_SHOWN })}</Text>
                </Tip>
              ) : null}
            </Group>
          ) : null}
        </View>
      )}

      {data.suggestions.length || data.upNext.lookAround.supported ? (
        <Group
          title={t("Suggestions")}
          count={data.suggestions.length}
          styles={styles}
          open={data.suggestions.length > 0}
          trailing={
            data.upNext.lookAround.supported ? (
              <Button kind="quiet" size="small" icon="Telescope" tooltip={t("Look around now for next steps; suggestions show here")} label={t(data.upNext.lookAround.running || look.isPending ? "Looking around…" : "Look now")} disabled={data.upNext.lookAround.running || look.isPending || !bot.enabled} styles={styles} center flush="end" onPress={() => look.mutate()} />
            ) : null
          }
        >
          {data.suggestions.length === 0 ? <Text style={[styles.muted, { paddingVertical: 8, paddingLeft: 24 }]}>{t(bot.lookAround.on ? "Next steps from looking around show here." : "Look around is off. Turn it on in Settings, or Look now.")}</Text> : null}
          {data.suggestions.map((suggestion) => (
            <SuggestionRow key={suggestion.id} suggestion={suggestion} botId={bot.id} styles={styles} navigation={navigation} compact={compact} />
          ))}
          {look.error ? <Text style={[styles.danger, { paddingLeft: 24 }]}>{errorText(look.error)}</Text> : null}
        </Group>
      ) : null}
      </View>

      <View style={view === "automations" ? { gap: 20 } : { display: "none" }}>
      <View style={{ gap: 10 }}>
        <View style={[styles.spread, { flexWrap: "wrap" }]}>
          <SectionHeader title={t("Automations")} count={data.automations.length} icon="CalendarClock" styles={styles} />
          <Button kind="primary" size="small" icon="Plus" label={t("New automation")} tooltip={t(editing ? "Finish or cancel the open draft before starting another" : "Run a prompt on a schedule")} disabled={editing !== null} styles={styles} onPress={() => setEditing("new")} />
        </View>
        {editing ? <AutomationEditor key={editing === "new" ? "new" : editing.id} botId={bot.id} automation={editing === "new" ? null : editing} styles={styles} onDone={() => setEditing(null)} /> : null}
        {data.automations.length === 0 && !editing ? (
          <View style={styles.emptyState}>
            <FixedIcon name="CalendarClock" size={28} color={styles.colors.foregroundMuted} />
            <Text style={styles.section}>{t("No automations yet")}</Text>
            <Text style={[styles.muted, { textAlign: "center", maxWidth: 420 }]}>{t('Run a prompt on a schedule, every few minutes, or from a webhook. Or ask {name} in chat: "every weekday at 9, summarize new issues".', { name: bot.name })}</Text>
          </View>
        ) : null}
         {data.automations.map((automation) => (editing !== "new" && editing?.id === automation.id ? null : <AutomationRow key={automation.id} automation={automation} botId={bot.id} styles={styles} onEdit={() => setEditing(automation)} editDisabled={editing !== null} compact={compact} navigation={navigation} />))}
        {editing ? <Text style={styles.small}>{t("Your draft stays open while you switch tabs. Save or Cancel before editing another automation.")}</Text> : null}
      </View>

      <Disclosure title={t("Up next: look around and memory upkeep")} styles={styles}>
        <View style={styles.itemRow}>
          <View style={{ width: 18, alignItems: "center", paddingTop: 3 }}>
            <Icon name="Telescope" size={14} color={styles.colors.foregroundMuted} />
          </View>
          <Tip styles={styles} tooltip={t("Change look around in Settings")} accessibilityRole="button" accessibilityLabel={t("Look around settings")} onPress={() => openSection("look")} style={{ flex: 1, minWidth: 0, gap: 2, borderRadius: 6, marginHorizontal: -4, paddingHorizontal: 4 }}>
            <Text style={styles.title}>{t("Look around")}</Text>
            <Text style={styles.small}>
              {!data.upNext.lookAround.supported ? t("Needs Claude Code") : !bot.lookAround.on ? t("Off") : `${bot.lookAround.weekdaysOnly ? t("{schedule}, weekdays", { schedule: t(LOOK_AROUND_LABELS[bot.lookAround.every]) }) : t(LOOK_AROUND_LABELS[bot.lookAround.every])}${data.upNext.lookAround.next ? ` · ${t("next {time}", { time: when(data.upNext.lookAround.next) })}` : ""}`}
              {data.upNext.lookAround.last ? ` · ${t("last {time}", { time: relativeTime(data.upNext.lookAround.last) })}` : ""}
            </Text>
          </Tip>
        </View>
        <View style={styles.itemRow}>
          <View style={{ width: 18, alignItems: "center", paddingTop: 3 }}>
            <Icon name="Sparkles" size={14} color={styles.colors.foregroundMuted} />
          </View>
          <Tip styles={styles} tooltip={t("Change tidy memory in Knowledge")} accessibilityRole="button" accessibilityLabel={t("Tidy memory settings")} onPress={() => openSection("tidy")} style={{ flex: 1, minWidth: 0, gap: 2, borderRadius: 6, marginHorizontal: -4, paddingHorizontal: 4 }}>
            <Text style={styles.title}>{t("Tidy memory")}</Text>
            <Text style={styles.small}>
              {!data.upNext.tidyUp.supported ? t("Needs Claude Code") : !bot.tidyUp.on ? t("Off") : t("{schedule}, after a day with new chats", { schedule: t(TIDY_UP_LABELS[bot.tidyUp.every]) })}
              {data.upNext.tidyUp.last ? ` · ${t("last {time}", { time: relativeTime(data.upNext.tidyUp.last) })}` : ""}
            </Text>
          </Tip>
        </View>
      </Disclosure>
      </View>
    </View>
  );
}
