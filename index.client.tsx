import { defineTranslations, type PluginClientContext, type PluginScreenProps, useTranslation } from "@getpaseo/plugin/client";
import type { ComponentType } from "react";
import { BotsAttention } from "./client/attention-block";
import { BotChatsSection, OpenChatScreen } from "./client/bot-chats";
import { BotScreen } from "./client/bot-screen";
import { BotChatFooter } from "./client/chat-footer";
import { OperationsScreen } from "./client/operations-screen";
import { ComposerBotPicker } from "./client/composer-picker";
import { setLocaleSource } from "./client/i18n";
import { NewBotScreen, TemplatesScreen } from "./client/new-bot-screen";
import { SidebarSettingsScreen } from "./client/sidebar-settings";
import { WorkspaceBotBadge } from "./client/workspace-badge";
import { ChatQuestionCard } from "./client/question-card";
import { QUESTION_CARD, questionCardOf, questionCardSchema } from "./shared/chat-cards";

const titles = defineTranslations({
  resources: {
    en: {
      bot: "Bot",
      bots: "Bots",
      newBot: "New bot",
      templates: "Bot templates",
      chat: "Bot chat",
      sidebar: "Sidebar",
      commandSidebar: "Botwise: choose which bots the sidebar shows",
      commandOpen: "Open Botwise",
      commandTemplates: "Botwise: browse bot templates",
      commandNewBot: "Botwise: new bot",
    },
    ko: {
      bot: "봇",
      bots: "봇",
      newBot: "새 봇",
      templates: "봇 템플릿",
      chat: "봇 채팅",
      sidebar: "사이드바",
      commandSidebar: "Botwise: 사이드바에 표시할 봇 선택",
      commandOpen: "Botwise 열기",
      commandTemplates: "Botwise: 봇 템플릿 둘러보기",
      commandNewBot: "Botwise: 새 봇",
    },
  },
});

// t() reads the language while rendering, so each registered component renders again when the owner changes it.
function live<Props extends object>(Component: ComponentType<Props>) {
  return function Live(props: Props) {
    useTranslation(titles);
    return <Component {...props} />;
  };
}

export default function contribute(client: PluginClientContext) {
  setLocaleSource(client.i18n);
  const openScreen = (input: { screenId: string; params?: Record<string, string> }) => client.openScreen(input);
  const removers = [
    client.addScreen({ id: "bots", title: "Botwise", Component: live((props: PluginScreenProps) => <OperationsScreen {...props} openScreen={openScreen} />) }),
    client.addScreen({ id: "bot", title: titles.message("bot"), Component: live((props: PluginScreenProps) => <BotScreen {...props} openScreen={openScreen} />) }),
    client.addScreen({ id: "new-bot", title: titles.message("newBot"), Component: live((props: PluginScreenProps) => <NewBotScreen {...props} openScreen={openScreen} />) }),
    client.addScreen({ id: "templates", title: titles.message("templates"), Component: live((props: PluginScreenProps) => <TemplatesScreen {...props} openScreen={openScreen} />) }),
    client.addScreen({ id: "open-chat", title: titles.message("chat"), Component: live((props: PluginScreenProps) => <OpenChatScreen {...props} openScreen={openScreen} />) }),
    // A bot's item question shows as an answerable card where it asked.
    client.addTimelineTransformer({ id: "item-questions", query: { itemType: "tool_call" }, transform({ item }) {
      const card = questionCardOf(item);
      return card ? { items: [{ type: "plugin", ...QUESTION_CARD, data: card }] } : undefined;
    } }),
    client.addTimelineRenderer({ ...QUESTION_CARD, schema: questionCardSchema, Component: live(ChatQuestionCard) }),
    client.addSidebarHeaderItem({ id: "bots", title: "Botwise", Component: live(BotsAttention) }),
    client.addSidebarHeaderItem({ id: "chats", title: titles.message("bots"), Component: live(BotChatsSection) }),
    client.addSettingsScreen({ id: "sidebar", title: titles.message("sidebar"), icon: "PanelLeft", Component: live(SidebarSettingsScreen) }),
    client.addCommandCenterItem({
      id: "sidebar-settings",
      title: titles.message("commandSidebar"),
      icon: "PanelLeft",
      keywords: ["botwise", "bots", "sidebar", "all bots", "needs you", "attention", "봇", "사이드바", "모든 봇", "확인 필요"],
      context: "global",
      onSelect({ openSettings }) {
        openSettings("sidebar");
      },
    }),
    client.addCommandCenterItem({
      id: "open-bots",
      title: titles.message("commandOpen"),
      icon: "Bot",
      keywords: ["botwise", "bot", "bots", "role", "assistant", "needs you", "approvals", "봇", "역할", "어시스턴트", "확인 필요", "승인"],
      context: "global",
      onSelect({ openScreen: open }) {
        open({ screenId: "bots" });
      },
    }),
    client.addCommandCenterItem({
      id: "templates",
      title: titles.message("commandTemplates"),
      icon: "LayoutTemplate",
      keywords: ["botwise", "bot", "template", "pull request review", "ci failures", "standup", "봇", "템플릿", "PR 리뷰", "CI 실패", "스탠드업"],
      context: "global",
      onSelect({ openScreen: open }) {
        open({ screenId: "templates" });
      },
    }),
    client.addCommandCenterItem({
      id: "new-bot",
      title: titles.message("commandNewBot"),
      icon: "Plus",
      keywords: ["botwise", "bot", "create", "template", "봇", "새 봇", "만들기", "생성", "템플릿"],
      context: "global",
      onSelect({ openScreen: open }) {
        open({ screenId: "new-bot" });
      },
    }),
  ];
  // Apps older than these contribution points lack the methods; Botwise works without them.
  if (typeof client.addComposerItem === "function") removers.push(client.addComposerItem({ id: "bot", Component: live(ComposerBotPicker) }));
  if (typeof client.addWorkspaceRowBadgeItem === "function") removers.push(client.addWorkspaceRowBadgeItem({ id: "bot", title: titles.message("bot"), icon: "Bot", Component: live(WorkspaceBotBadge) }));
  if (client.addChatFooterItem) removers.push(client.addChatFooterItem({ id: "bot", Component: live(BotChatFooter) }));
  return () => {
    for (const remove of removers) remove();
    setLocaleSource(null);
  };
}
