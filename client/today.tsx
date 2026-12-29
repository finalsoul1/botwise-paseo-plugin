import { useRpc } from "@getpaseo/plugin/client";
import { SettingsSwitch, TextInput } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { prioritiesRpc, type Priority, type PriorityAction } from "../shared/proactivity";
import { Button, Chip, errorText, Field, type Styles } from "./ui";

export function Today({ styles }: { styles: Styles }) {
  const call = useRpc(prioritiesRpc);
  const cache = useQueryClient();
  const queryKey = ["bots", "today"];
  const query = useQuery({ queryKey, queryFn: () => call({ action: "list" }), refetchInterval: 30_000, gcTime: 0 });
  const [selected, select] = useState("");
  const [expanded, expand] = useState(false);
  const [all, showAll] = useState(false);
  const [edit, setEdit] = useState<Priority | null>(null);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const reset = () => { setEdit(null); setTitle(""); setDue(""); };
  const save = useMutation({ mutationFn: async (input: PriorityAction) => {
    if (input.action === "save") {
      if (!input.title.trim() || !/^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/.test(input.due) || !Number.isFinite(Date.parse(input.due)) || !new Date(input.due).toISOString().startsWith(input.due.slice(0, -1))) throw new Error("Enter a commitment and a UTC time like 2030-05-15T16:00Z.");
      input = { ...input, due: new Date(input.due).toISOString() };
    }
    return call(input);
  }, onSuccess: (data,input) => {
    cache.setQueryData(queryKey, data);
    if (input.action === "save" || input.action === "delete") reset();
  } });
  if (query.error) return <Text accessibilityRole="alert" style={styles.danger}>Today unavailable: {errorText(query.error)}</Text>;
  if (!query.data) return <Text style={styles.muted}>Checking priorities…</Text>;
  if (!query.data.available) return <Text style={styles.muted}>Today is locked. This Paseo session does not verify the owner.</Text>;
  const { bots, rows } = query.data;
  const bot = bots.find(row => row.id === selected) ?? bots[0];
  if (!bot) return null;
  const busy = save.isPending;
  return <View style={[styles.card, { gap: 12 }]}>
    <View style={styles.row}><Text accessibilityRole="header" style={styles.section}>Today</Text><Button styles={styles} label={expanded ? "Close settings" : "Manage priorities"} onPress={() => expand(!expanded)} /></View>
    {!rows.length ? <Text style={styles.muted}>{bots.some(row => row.enabled) ? "No priorities due. Add a commitment in Manage priorities." : "Choose a bot in Manage priorities to get started."}</Text> : null}
    {(all ? rows : rows.slice(0,3)).map(row => <View key={row.key} style={{ gap: 6 }}>
      <Text style={styles.small}>{row.name} · {row.reason}{row.due ? ` · ${new Date(row.due).toLocaleString()}` : ""}</Text>
      <Text style={styles.title}>{row.title}</Text>
      {row.quote ? <Text selectable style={styles.muted}>Source: {row.quote}</Text> : null}
      {row.draftState && !row.draft ? <Text style={styles.muted}>{row.draftState === "failed" ? "Draft failed. Check Claude sign-in and edit to retry." : "Draft reserved. If interrupted, edit the commitment to try again."}</Text> : null}
      {row.draft ? <Text selectable style={styles.body}>Private draft: {row.draft}</Text> : null}
      <View style={styles.row}>
        <Button styles={styles} disabled={busy} size="small" label="Snooze 1 hour" onPress={() => save.mutate({ action: "snooze", key: row.key, until: new Date(Date.now()+3600000).toISOString() })} />
        {row.revision && row.due ? <Button styles={styles} size="small" label="Edit" onPress={() => { select(row.botId); setEdit(row); setTitle(row.title); setDue(row.due!.slice(0,16)+"Z"); expand(true); }} /> : null}
      </View>
    </View>)}
    {rows.length > 3 ? <Button styles={styles} label={all ? "Show top three" : `Show all ${rows.length}`} onPress={() => showAll(!all)} /> : null}
    {expanded ? <View style={{ gap: 10 }}>
      <View style={styles.row}>{bots.map(row => <Chip key={row.id} styles={styles} label={row.name} on={bot.id === row.id} onPress={() => { reset(); select(row.id); }} />)}</View>
      <SettingsSwitch label="Include this bot in Today" value={bot.enabled} disabled={busy} onValueChange={enabled => { reset(); save.mutate({ action: "settings", botId: bot.id, enabled, capture: false, slack: false }); }} />
      {bot.enabled ? <>
        <SettingsSwitch label="Capture dated promises" hint="Direct owner messages only. Example: I’ll send notes by Friday. Dates default to 5 PM on the host. Say “Move send notes to Monday” or “Cancel send notes”. Stores the original sentence locally. Requires memory." disabled={busy || !bot.memory} value={bot.capture} onValueChange={capture => save.mutate({ action: "settings", botId: bot.id, enabled: true, capture, slack: bot.slack })} />
        <SettingsSwitch label="Write private AI drafts" hint="Sends the title and deadline to Claude within 24 hours of the deadline. Uses your Claude plan, up to 10 calls a day across bots. Never sends the draft to Slack." value={!!bot.drafts} disabled={busy} onValueChange={drafts => save.mutate({ action:"settings", botId:bot.id, enabled:true, capture:bot.capture && bot.memory, slack:bot.slack, drafts })} />
        <SettingsSwitch label="Show titles in Slack Home" hint="Requires owner commands. Slack can retain published titles. Refresh Home to see changes." value={bot.slack} disabled={busy} onValueChange={slack => save.mutate({ action: "settings", botId: bot.id, enabled: true, capture: bot.capture && bot.memory, slack })} />
        <Field label="Commitment" styles={styles}><TextInput accessibilityLabel="Commitment" style={styles.input} value={title} onChangeText={setTitle} maxLength={120} /></Field>
        <Field label="Deadline (UTC)" styles={styles}><TextInput accessibilityLabel="Deadline (UTC)" style={styles.input} value={due} onChangeText={setDue} placeholder="2030-05-15T16:00Z" /></Field>
        <View style={styles.row}><Button styles={styles} disabled={busy} label={edit ? "Save changes" : "Add commitment"} onPress={() => save.mutate({ action: "save", botId: bot.id, key: edit?.key, revision: edit?.revision, title, due })} />
        {edit ? <><Button styles={styles} label="Cancel" onPress={reset} /><Button styles={styles} disabled={busy} kind="danger" label="Delete commitment" onPress={() => save.mutate({ action: "delete", botId: edit.botId, key: edit.key, revision: edit.revision! })} /></> : null}</View>
      </> : null}
    </View> : null}
    {save.error ? <Text accessibilityRole="alert" style={styles.danger}>{errorText(save.error)}</Text> : null}
  </View>;
}
