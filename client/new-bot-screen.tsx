import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useState } from "react";
import { Text, View } from "react-native";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { CATEGORY_LABELS, SKILL_LINES, TEMPLATE_CATEGORIES, TEMPLATES, type BotTemplate, type TemplateCategory } from "../shared/templates";
import { BotAvatar, templateAvatar } from "./avatar";
import { BotForm } from "./bot-form";
import { t } from "./i18n";
import { useRevealSelected } from "./reveal-selected";
import { templatePreviewSummary } from "./template-preview";
import { Button, Chip, Disclosure, FixedIcon, type Styles, TextInput, Tip, useStyles } from "./ui";

type OpenScreen = (input: { screenId: string; params?: Record<string, string> }) => void;

const avatarOf = templateAvatar;

// New-bot screen: a name, a picture, who it is, where it runs, Create. Templates are one tap away.
export function NewBotScreen({ theme, layout, params, openScreen }: PluginScreenProps & { openScreen: OpenScreen }) {
  const styles = useStyles(theme, layout.compact);
  const template = TEMPLATES.find((candidate) => candidate.id === params.template);
  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { maxWidth: 640 }]}>
      <View style={{ gap: 6 }}>
        <View style={styles.row}>
          <Button kind="quiet" size="small" icon="ChevronLeft" label={t(template ? "Templates" : "Bots")} styles={styles} flush="start" onPress={() => openScreen({ screenId: template ? "templates" : "bots" })} />
        </View>
        <Text accessibilityRole="header" style={styles.heading}>
          {template ? t("New bot from {name}", { name: t(template.name) }) : t("New bot")}
        </Text>
        {template ? <Text style={styles.muted}>{t(template.firstChat)}</Text> : null}
      </View>
      <BotForm key={template?.id ?? "scratch"} template={template} styles={styles} onCancel={() => openScreen({ screenId: "bots" })} onSaved={(bot) => openScreen({ screenId: "bot", params: { botId: bot.id } })} />
      {!template ? (
        <Tip styles={styles} tooltip={t("Start from a ready-made job")} accessibilityRole="button" accessibilityLabel={t("Browse templates")} onPress={() => openScreen({ screenId: "templates" })} style={[styles.card, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
          <FixedIcon name="LayoutTemplate" size={18} color={styles.colors.accent} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.title}>{t("Browse templates")}</Text>
            <Text style={styles.small}>{t("{count} jobs to start from: pull request review, CI failures, standup notes and more.", { count: TEMPLATES.length })}</Text>
          </View>
          <FixedIcon name="ChevronRight" size={16} color={styles.colors.foregroundMuted} />
        </Tip>
      ) : null}
    </ScrollView>
  );
}

function TemplateDetail({ template, styles, onUse }: { template: BotTemplate; styles: Styles; onUse(): void }) {
  return (
    <View style={{ gap: 16 }}>
      <View style={{ flexDirection: "row", gap: 14, alignItems: "center" }}>
        <BotAvatar avatar={avatarOf(template)} size={56} styles={styles} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={styles.heading}>{t(template.name)}</Text>
          <Text style={styles.small}>{t("Template")} · {t(CATEGORY_LABELS[template.category])}</Text>
        </View>
      </View>
      <Text style={styles.body}>{t(template.line)}</Text>
      <View style={{ gap: 6 }}>
        {templatePreviewSummary(template).map((line) => <Text key={line} style={styles.small}>{line}</Text>)}
      </View>
      <View style={styles.row}>
        <Button kind="primary" label={t("Use template")} tooltip={t("Make a bot from {name}; you can change everything before it is created", { name: t(template.name) })} styles={styles} onPress={onUse} />
      </View>
      <Disclosure key={template.id} title={t("Template details")} summary={t("First task, examples and included skills")} styles={styles}>
      <View style={styles.fields}>
        {[
          ["Watches", template.watches],
          ["Does", template.does],
          ["Reports", template.reports],
        ].map(([label, value]) => (
          <View key={label} style={styles.fieldRow}>
            <Text style={styles.fieldLabel}>{t(label)}</Text>
            <Text style={[styles.body, { flex: 1 }]}>{t(value)}</Text>
          </View>
        ))}
      </View>
      <View style={{ gap: 6 }}>
        <Text style={styles.groupTitle}>{t("What it does first")}</Text>
        <Text style={styles.body}>{t(template.firstChat)}</Text>
      </View>
      {template.example.length ? (
        <View style={{ gap: 6 }}>
          <Text style={styles.groupTitle}>{t("Example")}</Text>
          <View style={styles.code}>
            {template.example.map((line) => (
              <Text key={line} style={[styles.body, { fontSize: styles.font(13) }]}>
                {t(line)}
              </Text>
            ))}
          </View>
        </View>
      ) : null}
      <View style={{ gap: 6 }}>
        <Text style={styles.groupTitle}>{t("Comes with")}</Text>
        {template.schedules.map((schedule) => (
          <View key={schedule.id} style={[styles.row, { flexWrap: "nowrap" }]}>
            <FixedIcon name="CalendarClock" size={14} color={styles.colors.foregroundMuted} />
            <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>
              {t(schedule.what)}: {t(schedule.when)}
            </Text>
            <Text style={[styles.small, { flexShrink: 0 }]}>{t("Off")}</Text>
          </View>
        ))}
        {template.events.map((event) => (
          <View key={event.id} style={[styles.row, { flexWrap: "nowrap" }]}>
            <FixedIcon name="Zap" size={14} color={styles.colors.foregroundMuted} />
            <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>{t(event.name)}</Text>
            <Text style={[styles.small, { flexShrink: 0 }]}>{t("Set up in Connectors")}</Text>
          </View>
        ))}
        {template.skills.map((skill) => (
          <View key={skill} style={[styles.row, { flexWrap: "nowrap" }]}>
            <FixedIcon name="BookOpen" size={14} color={styles.colors.foregroundMuted} />
            <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>
              {skill}: <Text style={styles.muted}>{t(SKILL_LINES[skill])}</Text>
            </Text>
          </View>
        ))}
        {template.schedules.length + template.events.length + template.skills.length === 0 ? <Text style={styles.muted}>{t("Nothing extra: tell it what to do and when in its first chat.")}</Text> : null}
        {template.connectors.length ? <Text style={styles.small}>{t("Works best with: {connectors}.", { connectors: template.connectors.join(", ") })}</Text> : null}
      </View>
      </Disclosure>
    </View>
  );
}

// Room for a chip's focus ring, which the scrolling row would clip.
const CHIP_RING = 3;

// Template browser: categories, search, a list, and the chosen template's details.
export function TemplatesScreen({ theme, layout, params, openScreen }: PluginScreenProps & { openScreen: OpenScreen }) {
  const styles = useStyles(theme, layout.compact);
  const [category, setCategory] = useState<TemplateCategory | "all">("all");
  const reveal = useRevealSelected(category);
  const [query, setQuery] = useState("");
  const selected = TEMPLATES.find((candidate) => candidate.id === params.template) ?? null;
  const q = query.trim().toLowerCase();
  const list = TEMPLATES.filter((template) => (category === "all" || template.category === category) && (!q || `${template.name} ${template.line} ${template.does}\n${t(template.name)} ${t(template.line)} ${t(template.does)}`.toLowerCase().includes(q)));
  const pick = (template: BotTemplate) => openScreen({ screenId: "templates", params: { template: template.id } });
  const use = (template: BotTemplate) => openScreen({ screenId: "new-bot", params: { template: template.id } });
  const wide = !layout.compact;
  const c = styles.colors;

  const listView = (
    <View style={{ gap: 12, flex: wide ? 1 : undefined, minWidth: 0 }}>
      <TextInput styles={styles} accessibilityLabel={t("Search templates")} style={styles.input} value={query} onChangeText={setQuery} placeholder={t("Search templates")} autoCorrect={false} />
      <ScrollView {...reveal.row} horizontal showsHorizontalScrollIndicator={false} accessibilityRole="radiogroup" style={{ flexGrow: 0, margin: -CHIP_RING }} contentContainerStyle={{ gap: 6, padding: CHIP_RING }}>
        <Chip label={t("All")} on={category === "all"} styles={styles} {...reveal.item("all")} onPress={() => setCategory("all")} />
        {TEMPLATE_CATEGORIES.map((id) => (
          <Chip key={id} label={t(CATEGORY_LABELS[id])} on={category === id} styles={styles} {...reveal.item(id)} onPress={() => setCategory(id)} />
        ))}
      </ScrollView>
      <View>
        {list.map((template) => {
          const on = selected?.id === template.id;
          return (
            <Tip key={template.id} styles={styles} hoverFill={!on} tooltip={`${t(template.name)} · ${t(template.line)}`} accessibilityRole="button" accessibilityLabel={`${t(template.name)}. ${t(template.line)}`} accessibilityState={{ selected: on }} onPress={() => pick(template)} style={[styles.itemRow, { minHeight: 56 }, on ? { backgroundColor: c.surface2 } : null]}>
              <BotAvatar avatar={avatarOf(template)} size={36} styles={styles} />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={styles.title} numberOfLines={1}>
                  {t(template.name)}
                </Text>
                <Text style={styles.small} numberOfLines={2}>
                  {t(template.line)}
                </Text>
              </View>
              {template.schedules.length ? <FixedIcon name="CalendarClock" size={13} color={c.foregroundMuted} /> : null}
            </Tip>
          );
        })}
        {list.length === 0 ? (
          <View style={{ gap: 10, paddingVertical: 16 }}>
            <Text style={styles.muted}>{t("No templates match \"{query}\".", { query })}</Text>
            <Button kind="secondary" label={t("Start a blank bot")} tooltip={t("Make a bot without a template")} styles={styles} onPress={() => openScreen({ screenId: "new-bot" })} />
          </View>
        ) : null}
      </View>
    </View>
  );

  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { maxWidth: 1080 }]}>
      <View style={{ gap: 6 }}>
        <View style={styles.row}>
          <Button kind="quiet" size="small" icon="ChevronLeft" label={t(selected && !wide ? "All templates" : "New bot")} styles={styles} flush="start" onPress={() => (selected && !wide ? openScreen({ screenId: "templates" }) : openScreen({ screenId: "new-bot" }))} />
        </View>
        <Text accessibilityRole="header" style={styles.heading}>
          {t("Bot templates")}
        </Text>
        <Text style={styles.muted}>{t("Each reports first and acts once you say so. Its schedules start turned off.")}</Text>
      </View>
      {wide ? (
        <View style={{ flexDirection: "row", gap: 28, alignItems: "flex-start" }}>
          {listView}
          <View style={{ flex: 1.2, minWidth: 0 }}>{selected ? <TemplateDetail template={selected} styles={styles} onUse={() => use(selected)} /> : <View style={styles.emptyState}><Text style={styles.muted}>{t("Pick a template to see what it does.")}</Text></View>}</View>
        </View>
      ) : selected ? (
        <TemplateDetail template={selected} styles={styles} onUse={() => use(selected)} />
      ) : (
        listView
      )}
    </ScrollView>
  );
}
