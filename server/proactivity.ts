import { PipelineStore } from "./pipeline-store";
import { Routes } from "./observation-routing";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { preferences, type Priority, type PriorityAction } from "../shared/proactivity";
import { isOpen } from "../shared/items";
import { ItemStore } from "./items";
import { readJson, type BotStore } from "./store";
import type { Vault } from "./connectors/vault";

// Older daemons give RPCs only a Paseo handle. Never treat its presence as human identity.
const caller = z.object({ account: z.object({ id: z.literal("owner"), service: z.literal(false) }), origin: z.object({ sessionId: z.string().min(1), transport: z.enum(["local_ipc", "direct"]), agentId: z.never().optional(), scheduleId: z.never().optional() }) });
export const ownerContext = (context: unknown) => caller.safeParse(context).success;
const message = z.object({ type: z.literal("user_message"), author: z.object({ accountId: z.literal("owner") }), clientMessageId: z.string().min(1), text: z.string().max(300) });
export function commitment(item: unknown, expected: string) {
  const parsed = message.safeParse(item);
  if (!parsed.success || parsed.data.clientMessageId !== expected) return null;
  const quote = parsed.data.text.trim();
  const match = /^I(?: will|['’]ll) (?!not\b)([^\n"<>]{1,120}?) by (\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?Z)[.!]?$/i.exec(quote);
  if (!match || !Number.isFinite(Date.parse(match[2]))) return null;
  const due = new Date(match[2]).toISOString();
  return due.startsWith(match[2].slice(0,-1)) ? { title: match[1], due, quote } : null;
}
const record = z.object({ key: z.string(), revision: z.number().int().positive(), title: z.string().min(1).max(120), due: z.string().datetime(), quote: z.string().max(300).optional(), source: z.string().optional() });
const file = preferences.extend({ version: z.literal(1), entries: z.array(record).max(100) });
const snoozes = z.record(z.string(), z.string().datetime());
const defaults = { version: 1 as const, enabled: false, capture: false, slack: false, entries: [] };
const day = 86_400_000;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export class Priorities {
  constructor(private readonly bots: BotStore, private readonly vault?: Vault) {}
  private path(id: string) { return join(this.bots.dir(id), "proactivity.json"); }
  private read(id: string) { return readJson(this.path(id), file, file.parse(defaults)); }
  private write(id: string, data: z.infer<typeof file>) { return this.bots.writeAtomic(this.path(id), JSON.stringify(file.parse(data)), 0o600); }
  private get snoozePath() { return join(this.bots.root, "snoozes.json"); }
  async settings() {
    return Promise.all((await this.bots.list()).filter(bot => bot.enabled).map(async bot => ({ id: bot.id, name: bot.name, memory: bot.memoryEnabled, ...preferences.parse(await this.read(bot.id)) })));
  }
  async canCapture(id: string) {
    const bot = await this.bots.get(id);
    if (!bot.enabled || !bot.memoryEnabled) return false;
    const config = await this.read(id);
    return config.enabled && config.capture;
  }
  async capture(id: string, agent: string, turn: string, item: unknown, messageId: string) {
    const found = commitment(item, messageId);
    if (!found || Date.parse(found.due) <= Date.now()) return;
    await this.bots.serialize(async () => {
      if (!await this.canCapture(id)) return;
      const data = await this.read(id);
      const key = `chat:${id}:${digest(JSON.stringify([agent, turn, messageId]))}`;
      if (data.entries.some(row => row.key === key)) return;
      data.entries.push({ key, ...found, revision: 1, source: `${agent}:${turn}:${messageId}` });
      await this.write(id, data);
    });
  }
  async apply(input: PriorityAction) {
    if (input.action === "list") return;
    await this.bots.serialize(async () => {
      if (input.action === "snooze") {
        if (Date.parse(input.until) <= Date.now() || !(await this.rows()).some(row => row.key === input.key)) throw new Error("Choose a visible priority and a future time.");
        const values = await readJson(this.snoozePath, snoozes, {});
        const active = Object.fromEntries(Object.entries(values).filter(([,until]) => Date.parse(until) > Date.now()));
        await this.bots.writeAtomic(this.snoozePath, JSON.stringify({ ...active, [input.key]: input.until }), 0o600);
        return;
      }
      const bot = await this.bots.get(input.botId);
      const data = await this.read(bot.id);
      if (input.action === "settings") {
        if (input.capture && (!bot.memoryEnabled || !input.enabled)) throw new Error("Enable memory and Today before capturing promises.");
        if (input.capture && (await this.settings()).some(other => other.id !== bot.id && other.capture)) throw new Error("Pilot: turn off capture for the other bot first.");
        Object.assign(data, preferences.parse(input));
      } else {
        if (!bot.enabled || !data.enabled) throw new Error("Today is off for this bot.");
        const entry = data.entries.find(row => row.key === input.key);
        if (input.key && (!entry || entry.revision !== input.revision)) throw new Error("This priority changed. Refresh before editing.");
        if (input.action === "delete") data.entries = data.entries.filter(row => row.key !== input.key);
        else {
          if (Date.parse(input.due) <= Date.now()) throw new Error("Choose a future deadline.");
          if (entry) Object.assign(entry, { title: input.title, due: input.due, revision: entry.revision + 1 });
          else data.entries.push({ key: `manual:${bot.id}:${randomUUID()}`, title: input.title, due: input.due, revision: 1 });
        }
      }
      await this.write(bot.id, data);
    });
  }
  async rows(slack = false, now = Date.now()): Promise<Priority[]> {
    const hidden = await readJson(this.snoozePath, snoozes, {});
    const rows = new Map<string, Priority & { rank: number }>();
    const credentials = await this.vault?.credentials();
    const subscriptions = credentials?.slack && this.vault ? (await this.vault.state()).subscriptions : [];
    const events = slack ? {} : await new Routes(this.bots).records();
    let reviews: Awaited<ReturnType<PipelineStore["listRuns"]>> | undefined;
    for (const bot of await this.bots.list()) {
      const access = bot.connectors.slack;
      if (!bot.enabled || (slack && (!access?.on || !access.ownerCommands))) continue;
      const data = await this.read(bot.id);
      if (!data.enabled || (slack && !data.slack)) continue;
      const base = { botId: bot.id, name: bot.name };
      for (const entry of data.entries) {
        if (entry.source && (!bot.memoryEnabled || !data.capture)) continue;
        const left = Date.parse(entry.due) - now;
        const draft = left > 0 && left <= day ? `I’m following up on this commitment: ${entry.title}. The deadline is ${entry.due}.` : undefined;
        rows.set(entry.key, { ...base, ...entry, rank: left <= 0 ? 1 : left <= day ? 0 : 4, reason: left <= 0 ? "Overdue" : left <= day ? "Due within 24 hours" : "Upcoming", draft: slack ? undefined : draft, quote: slack ? undefined : entry.quote, source: slack ? undefined : entry.source });
      }
      for (const item of await new ItemStore(this.bots).list(bot.id)) {
        if (!isOpen(item.status)) continue;
        const key = `item:${bot.id}:${item.number}`;
        const blocked = item.status === "needs_you" || item.status === "waiting";
        rows.set(key, { ...base, key, title: item.title, rank: blocked ? 2 : 5, reason: blocked ? "Waiting for input" : `Task #${item.number}` });
      }
      const github = bot.connectors.github;
      if (!slack && github?.on && Object.keys(events).length) {
        reviews ??= await new PipelineStore(this.bots).listRuns();
        for (const review of reviews) {
          if (!review.requestKey.startsWith("watch:") || review.state !== "succeeded" || !review.instances[0]?.result) continue;
          const event = events[review.requestKey.slice(6)];
          if (!event?.linked || event.botId !== bot.id || event.destination !== `${review.definition.id}:${review.definition.revision}`) continue;
          if (!github.repos.some(repo => repo.toLowerCase() === event.repo) || (this.vault && credentials?.generations?.github !== event.generation)) continue;
          const key = `review:${review.id}`;
          rows.set(key, { ...base, key, title: `${event.repo}#${event.number}`, reason: "Specialist review", rank: 2, draft: review.instances[0].result.slice(0, 2000) });
        }
      }
      const sub = subscriptions.find(row => row.botId === bot.id && row.generation === credentials?.generations?.slack);
      if (sub && access?.on && access.ownerCommands) for (const q of sub.questions) {
        if (!sub.channels.includes(q.channel) || (access.channels.length && !access.channels.includes(q.channel))) continue;
        const key = `question:${credentials!.slack!.teamId}:${q.channel}:${q.ts}`;
        rows.set(key, { ...base, key, title: `Question in ${q.channel}`, reason: "Awaiting a reply", rank: 3 });
      }
    }
    return [...rows.values()].filter(row => !(Date.parse(hidden[row.key]) > now)).sort((a,b) => a.rank - b.rank || (a.due ?? "").localeCompare(b.due ?? "") || a.key.localeCompare(b.key));
  }
}

// A direct owner send and its completed timeline entry must agree. Keep no message text while waiting.
export class OwnerMessages {
  private readonly pending = new Map<string, string>();
  observe(request: { source: string; agent: { id: string }; messageId?: string; text: string }, context: unknown) {
    if (!request.messageId) return;
    const key = JSON.stringify([request.agent.id, request.messageId]);
    this.pending.delete(key);
    if (request.source !== "user" || !ownerContext(context) || request.text.length > 300) return;
    if (this.pending.size >= 256) this.pending.delete(this.pending.keys().next().value!);
    this.pending.set(key, digest(request.text));
  }
  async complete(service: Priorities, botId: string, agentId: string, turn: string, raw: unknown) {
    const parsed = message.safeParse(raw);
    if (!parsed.success) return;
    const id = parsed.data.clientMessageId;
    const key = JSON.stringify([agentId, id]);
    const expected = this.pending.get(key);
    this.pending.delete(key);
    if (expected === digest(parsed.data.text)) await service.capture(botId, agentId, turn, parsed.data, id);
  }
}
