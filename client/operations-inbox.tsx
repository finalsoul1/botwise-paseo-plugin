import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Text, View } from "react-native";
import { serverText, t } from "./i18n";
import { homeRpc, listBotsRpc } from "../shared/bots";
import { proposalsRpc } from "../shared/workflows";
import { NeedsYouCard, needsYouItems, useLiveBots } from "./needs-you";
import { Button, errorText, FixedIcon, Skeleton, type Styles } from "./ui";
import { inboxBotRows } from "./operations-inbox-model";

type OpenScreen = (input: { screenId: string; params?: Record<string, string> }) => void;

export function OperationsInbox({ styles, navigation, openScreen }: { styles: Styles; navigation: PluginScreenProps["navigation"]; openScreen: OpenScreen }) {
  const list = useRpc(listBotsRpc);
  const home = useRpc(homeRpc);
  const proposals = useRpc(proposalsRpc);
  useLiveBots();
  const bots = useQuery({ queryKey: ["bots", "list"], queryFn: () => list({}), refetchInterval: 15_000 });
  const rows = bots.data?.bots ?? [];
  const detail = useQueries({ queries: rows.map(({ bot }) => ({ queryKey: ["bots", "inbox", bot.id], queryFn: async () => ({ home: await home({ botId: bot.id }), proposals: await proposals({ botId: bot.id }) }), refetchInterval: 15_000 })) });
  const requests = needsYouItems(rows.map(({ bot, conversations }) => ({ botId: bot.id, botName: bot.name, conversations })));
  const loaded = detail.flatMap((query) => query.data ? [query.data] : []);
  const { questions, changes, uncertain } = inboxBotRows(loaded);
  const errors = detail.flatMap((query, index) => query.error ? [`${rows[index].bot.name}: ${errorText(query.error)}`] : query.data?.home.conversationsError ? [`${rows[index].bot.name}: ${serverText(query.data.home.conversationsError)}`] : []);
  const pending = bots.isPending || detail.some((query) => query.isPending);
  const waiting = requests.length + questions.length + changes.length + uncertain.length;
  return <View style={{ gap: 20 }}>
    <View style={{ gap: 4 }}>
      <Text accessibilityRole="header" style={[styles.heading, { fontSize: styles.font(22) }]}>{t("Inbox")}</Text>
      <Text style={styles.muted}>{pending ? t("Checking every bot…") : waiting ? t(waiting === 1 ? "{count} decision waiting across your bots" : "{count} decisions waiting across your bots", { count: waiting }) : t("Decisions from every bot land here")}</Text>
    </View>
    {bots.error ? <View style={styles.banner}><Text style={styles.danger}>{t("Could not read bot decisions: {error}", { error: errorText(bots.error) })}</Text><Button label={t("Refresh decisions")} styles={styles} onPress={() => void bots.refetch()} /></View> : null}
    {errors.map((message) => <Text key={message} accessibilityRole="alert" style={styles.danger}>{t("Some decisions could not be checked. {message}", { message })}</Text>)}
    {pending && !requests.length ? <Skeleton styles={styles} lines={3} /> : null}
    {requests.map((item) => <NeedsYouCard key={item.conversation.agentId} item={item} styles={styles} navigation={navigation} showBot />)}
    {questions.map(({ bot, item }) => <View key={`${bot.id}:${item.number}`} style={[styles.card, { borderColor: styles.colors.statusWarning, gap: 8 }]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><FixedIcon name="MessageCircleQuestion" size={14} color={styles.colors.statusWarning} /><Text style={styles.label}>{t("{bot} · Question on #{number}", { bot: bot.name, number: item.number })}</Text></View>
      <Text style={styles.title}>{item.title}</Text>
      <Text style={[styles.body, { fontWeight: "600" }]}>{serverText(item.questions.find((question) => question.answer === null)?.text ?? "") || t("Open this item to review what it needs.")}</Text>
      <View style={styles.row}><Button label={t("Answer")} kind="primary" size="small" styles={styles} onPress={() => openScreen({ screenId: "bot", params: { botId: bot.id, tab: "home", item: String(item.number) } })} /></View>
    </View>)}
    {changes.map(({ bot, proposal }) => <View key={proposal.id} style={[styles.card, { gap: 8 }]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><FixedIcon name="FileDiff" size={14} color={styles.colors.accent} /><Text style={styles.label}>{bot.name} · {t(proposal.state === "pending" ? "Proposed change" : "Check how the change applied")}</Text></View>
      <Text style={styles.title}>{proposal.title}</Text>
      {proposal.result ? <Text style={styles.warning}>{serverText(proposal.result)}</Text> : null}
      <View style={styles.row}><Button label={t("Review change")} kind="secondary" size="small" styles={styles} onPress={() => openScreen({ screenId: "bot", params: { botId: bot.id, tab: "home" } })} /></View>
    </View>)}
    {uncertain.map(({ home: data }) => <View key={data.bot.id} style={styles.banner}><Text style={styles.warning}>{t("{bot}: initial chat handoff needs inspection", { bot: data.bot.name })}</Text><Text style={styles.muted}>{t("The first prompt may have run. Inspect the recorded chat before allowing new prompts.")}</Text><View style={styles.row}><Button label={t("Inspect handoff")} styles={styles} onPress={() => openScreen({ screenId: "bot", params: { botId: data.bot.id, tab: "home" } })} /></View></View>)}
    {!pending && !bots.error && !errors.length && !requests.length && !questions.length && !changes.length && !uncertain.length ? <View style={[styles.emptyState, { borderStyle: "solid" }]}>
      <FixedIcon name="CircleCheck" size={28} color={styles.colors.statusSuccess} />
      <Text style={styles.section}>{t("You're all caught up")}</Text>
      <Text style={[styles.muted, { textAlign: "center", maxWidth: 420 }]}>{t("Approvals, questions and proposed changes from every bot appear here. Workflow decisions too.")}</Text>
      <Button label={t("Open your bots")} icon="Bot" styles={styles} onPress={() => openScreen({ screenId: "bots", params: { section: "bots" } })} />
    </View> : null}
  </View>;
}
