import { validateCitations, scopeOf, type BriefRequest, type Brief } from "./briefing";
import { classifyResult, emptyIntelligence, feedbackScore, noSources, parseIntelligence, recommend, recordFeedback, type Intelligence } from "./intelligence";
import type { InferenceInput } from "./drafts";
import { deadline } from "./deadlines";
import type { DraftInput } from "./drafts";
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
  const match = /^I(?: will|['’]ll| need to| have to) (?!not\b)([^\n"<>]{1,120}?) (?:by|on|before) (.+)$/i.exec(quote);
  const meeting = /^I have (?:a |an )?([^\n"<>]{1,100}?(?:meeting|review|presentation|interview|demo)) on (.+)$/i.exec(quote);
  const dated = match ?? meeting;
  if (!dated || !dated[1].trim()) return null;
  const due = deadline(dated[2]);
  return due ? { title: match ? dated[1].trim() : `Prepare for ${dated[1].trim()}`, due, quote } : null;
}
const record = z.object({ agent: z.string().optional(), draftState: z.enum(["claimed", "failed", "ready"]).optional(), generated: z.string().max(8000).optional(), key: z.string(), revision: z.number().int().positive(), title: z.string().min(1).max(120), due: z.string().datetime(), quote: z.string().max(300).optional(), source: z.string().optional() });
const file = preferences.extend({ version: z.literal(1), entries: z.array(record).max(100), seen: z.array(z.string()).max(500).default([]) });
const snoozes = z.record(z.string(), z.string().datetime());
const defaults = { version: 1 as const, enabled: false, capture: false, slack: false, entries: [] };
const day = 86_400_000;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export class Priorities {
  constructor(private readonly bots: BotStore, private readonly vault?: Vault, private readonly collect?: (input:BriefRequest)=>Promise<Brief>) {}
  private path(id: string) { return join(this.bots.dir(id), "proactivity.json"); }
  private read(id: string) { return readJson(this.path(id), file, file.parse(defaults)); }
  private write(id: string, data: z.infer<typeof file>) { return this.bots.writeAtomic(this.path(id), JSON.stringify(file.parse(data)), 0o600); }
  private get snoozePath() { return join(this.bots.root, "snoozes.json"); }
  private extraPath(id:string) { return join(this.bots.dir(id),"intelligence.json"); }
  private async extra(id:string) {
    return parseIntelligence(await readJson(this.extraPath(id),z.unknown(),emptyIntelligence()));
  }
  private persist(id:string,state:Intelligence) {
    return this.bots.writeAtomic(this.extraPath(id),JSON.stringify(parseIntelligence(state)),0o600);
  }
  async settings() {
    return Promise.all((await this.bots.list()).filter(bot => bot.enabled).map(async bot => {
      const info = await this.extra(bot.id);
      return {settingsRevision:info.revision,id:bot.id,name:bot.name,memory:bot.memoryEnabled,claude:bot.provider === "claude",...preferences.parse(await this.read(bot.id)),semantic:info.semantic,specialists:info.specialists,sources:info.sources,feedbackCount:info.feedbackCount,pending:info.candidates.filter(row=>row.state === "waiting").length,failed:info.candidates.filter(row=>row.state === "failed" || row.state === "claimed").length};
    }));
  }
  // Caller holds the shared store lock. Preserve five slots for upcoming drafts.
  private async reserve(now:number, semantic:boolean) {
    const path = join(this.bots.root, "draft-budget.json");
    const budget = await readJson(path,z.object({last:z.number(),used:z.number().int().nonnegative(),inferences:z.number().int().nonnegative().optional()}),{last:0,used:0});
    if (now < budget.last) throw new Error("Draft clock moved backwards.");
    const today = Math.floor(now/day) === Math.floor(budget.last/day);
    const used = today ? budget.used : 0, inferences = today ? budget.inferences ?? 0 : 0;
    if (used >= 10 || (semantic && inferences >= 5)) return false;
    await this.bots.writeAtomic(path,JSON.stringify({last:now,used:used+1,inferences:inferences+Number(semantic)}),0o600);
    return true;
  }
  async infer(id:string, classify:(input:InferenceInput)=>Promise<string>, now=Date.now()) {
    const claim = await this.bots.serialize(async()=>{
      const info = await this.extra(id);
      if (!info.semantic || !await this.canCapture(id)) return;
      const bot = await this.bots.get(id);
      const row = info.candidates.find(r=>r.state === "waiting");
      if (!row || bot.provider !== "claude" || !await this.reserve(now,true)) return;
      row.state = "claimed";
      row.claimedAt=now;
      await this.persist(id,info);
      return {key:row.key,text:row.text,at:row.at,epoch:info.epoch,model:bot.model};
    });
    if (!claim) return;
    let result:ReturnType<typeof classifyResult> | undefined;
    try { result = classifyResult(await classify({text:claim.text,model:claim.model}),claim.text,new Date(claim.at)); }
    finally {
      await this.bots.serialize(async()=>{
        const info = await this.extra(id);
        const row = info.candidates.find(r=>r.key===claim.key && r.state==="claimed");
        if (!row) return;
        const bot = await this.bots.get(id);
        if (!info.semantic || !await this.canCapture(id) || bot.provider!=="claude" || bot.model!==claim.model || info.epoch!==claim.epoch || result === null) info.candidates = info.candidates.filter(r=>r!==row);
        else if (!result) row.state="failed";
        else Object.assign(row,result,{state:"suggested"});
        await this.persist(id,info);
      });
    }
  }
  async canCapture(id: string) {
    const bot = await this.bots.get(id);
    if (!bot.enabled || !bot.memoryEnabled) return false;
    const config = await this.read(id);
    return config.enabled && config.capture;
  }
  async capture(id: string, agent: string, turn: string, item: unknown, messageId: string) {
    const parsed = message.safeParse(item);
    if (!parsed.success || parsed.data.clientMessageId !== messageId) return;
    const text = parsed.data.text.trim();
    const found = commitment(item, messageId);
    const correction = /^actually[, ]+(.+?) instead[.!]?$/i.exec(text);
    const move = /^(?:actually[, ]+)?(?:move|reschedule|change|postpone) (.{1,120}?) to (.+)$/i.exec(text) ?? /^(?:actually[, ]+)?make (it|that) (.+)$/i.exec(text) ?? (correction ? [text, "it", correction[1]] : null);
    const cancel = /^(?:actually[, ]+)?(?:cancel|drop|forget) (.{1,120}?)[.!]?$/i.exec(text);
    const implicit = !found && !move && !cancel;
    const due = found?.due ?? (move ? deadline(move[2]) : null);
    if (!implicit && !cancel && (!due || Date.parse(due) <= Date.now())) return;
    await this.bots.serialize(async () => {
      if (!await this.canCapture(id)) return;
      const data = await this.read(id);
      const key = `chat:${id}:${digest(JSON.stringify([agent, turn, messageId]))}`;
      if (data.seen.includes(key) || data.entries.some(row => row.key === key)) return;
      const info = await this.extra(id);
      if (info.seen.includes(key)) return;
      if (info.sources.conversations || info.semantic) {
        info.seen = [key,...info.seen].slice(0,500);
        if (info.sources.conversations) info.conversations = [{agent,turn,text,at:Date.now()},...info.conversations.filter(row=>row.at>Date.now()-7*day)].slice(0,50);
        if (implicit && info.semantic && text.length >= 12 && !/^[>"“/!]/.test(text)) {
          // Evict only failed or interrupted attempts; their message keys stay consumed.
          info.candidates=info.candidates.filter(row=>row.state!=="failed" && !(row.state==="claimed" && Date.now()-(row.claimedAt ?? row.at)>120000));
          if (info.candidates.length>=50) throw new Error("Review or dismiss Today suggestions before capturing more.");
          info.candidates.push({key,agent,text,at:Date.now(),state:"waiting"});
        }
        await this.persist(id,info);
      }
      if (implicit) return;
      const title = (found?.title ?? move?.[1] ?? cancel![1]).trim().toLowerCase();
      const same = data.entries.filter(row => (row.agent === agent || (!row.agent && row.source?.split(":")[0] === agent && !agent.includes(":"))) && (row.title.toLowerCase() === title || (!found && row.title.toLowerCase() === `prepare for ${title}`) || (!found && /^(it|that|this)$/.test(title))));
      if (same.length > 1 || (!found && !same.length)) return;
      data.seen = [key, ...data.seen].slice(0,500);
      const current = same[0];
      if (current) { info.briefs = info.briefs.filter(row=>row.key!==current.key); await this.persist(id,info); }
      if (cancel) data.entries = data.entries.filter(row => row !== current);
      else if (current) {
        current.agent = agent;
        current.due = due!;
        current.quote = text;
        current.source = `${agent}:${turn}:${messageId}`;
        current.revision++;
        delete current.generated;
        delete current.draftState;
      } else data.entries.push({ key, ...found!, agent, revision: 1, source: `${agent}:${turn}:${messageId}` });
      await this.write(id, data);
    });
  }
  async draft(id: string, generate: (input: DraftInput) => Promise<string>, now = Date.now()) {
    const claim = await this.bots.serialize(async () => {
      const bot = await this.bots.get(id);
      const data = await this.read(id);
      if (!data.enabled || !data.drafts || !bot.enabled || bot.provider !== "claude") return;
      const entry = data.entries.find(row => !row.draftState && (!row.source || (data.capture && bot.memoryEnabled)) && Date.parse(row.due) > now && Date.parse(row.due) <= now+day);
      if (!entry) return;
      if (!await this.reserve(now,false)) return;
      entry.draftState = "claimed";
      await this.write(id,data);
      const info = await this.extra(id);
      const credentials = await this.vault?.credentials() ?? {};
      const request = {bot,sources:info.sources,credentials,conversations:info.conversations,title:entry.title};
      return { ...entry, model:bot.model, request, scope:scopeOf(bot,info.sources,credentials,info.scopeRevision), contextual:Object.values(info.sources).some(Boolean) };
    });
    if (!claim) return;
    let output: string | undefined;
    let brief: Brief | undefined;
    try {
      if (claim.contextual) {
        if (!this.collect) throw new Error("Briefing sources unavailable.");
        brief = await this.collect(claim.request);
      }
      const allowed = await this.bots.serialize(async()=>{
        const bot = await this.bots.get(id), info = await this.extra(id), data = await this.read(id);
        return bot.enabled && data.enabled && data.drafts && (!claim.source || (bot.memoryEnabled && data.capture)) && data.entries.some(row=>row.key===claim.key && row.revision===claim.revision && row.draftState==="claimed") && scopeOf(bot,info.sources,await this.vault?.credentials() ?? {},info.scopeRevision)===claim.scope;
      });
      if (!allowed) return;
      const generated = await generate({title:claim.title, due:claim.due, model:claim.model, evidence:brief?.evidence});
      if (brief) validateCitations(generated,brief.refs);
      output=generated;
    }
    finally {
      await this.bots.serialize(async () => {
        const bot = await this.bots.get(id);
        const data = await this.read(id);
        const entry = data.entries.find(row => row.key === claim.key && row.revision === claim.revision && row.draftState === "claimed");
        if (!entry || !bot.enabled || !data.enabled || !data.drafts || bot.model !== claim.model || bot.provider !== "claude" || (entry.source && (!bot.memoryEnabled || !data.capture))) return;
        const info = await this.extra(id);
        if (scopeOf(bot,info.sources,await this.vault?.credentials() ?? {},info.scopeRevision)!==claim.scope) output=undefined;
        entry.draftState = output ? "ready" : "failed";
        if (brief && output) {
          info.briefs = info.briefs.filter(row=>row.key!==entry.key && data.entries.some(current=>current.key===row.key && current.revision===row.revision));
          info.briefs.push({key:entry.key,revision:entry.revision,body:output,refs:brief.refs,scope:claim.scope});
          await this.persist(id,info);
        } else entry.generated = output;
        await this.write(id,data);
      });
    }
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
      const info = await this.extra(bot.id);
      if (input.action === "resetFeedback") {
        info.scores={}; info.feedbackCount=0;
        await this.persist(bot.id,info);
        return;
      }
      if (input.action === "settings") {
        if (input.expectedRevision!==undefined && input.expectedRevision!==info.revision) throw new Error("Settings changed. Refresh Today before editing.");
        info.revision++;
        const previousSemantic=info.semantic;
        if (input.capture && (!bot.memoryEnabled || !input.enabled)) throw new Error("Enable memory and Today before capturing promises.");
        if (input.semantic && (!input.capture || bot.provider!=="claude")) throw new Error("Semantic suggestions require capture and a Claude bot.");
        const oldSources = JSON.stringify(info.sources);
        info.semantic = input.enabled && input.capture && (input.semantic ?? info.semantic);
        info.specialists = input.enabled && (input.specialists ?? info.specialists);
        if (!info.semantic) info.candidates = [];
        if (input.sources) info.sources = input.sources;
        if (!input.enabled || !(input.drafts ?? data.drafts)) info.sources={...noSources};
        if (!input.capture || !bot.memoryEnabled) info.sources.conversations=false;
        if (!info.sources.conversations) info.conversations=[];
        if (oldSources !== JSON.stringify(info.sources)) {
          info.briefs=[];
          info.scopeRevision++;
          for (const row of data.entries) { delete row.generated; delete row.draftState; row.revision++; }
        }
        if (previousSemantic!==info.semantic) info.epoch++;
        if (input.drafts && bot.provider !== "claude") throw new Error("Private drafts need a Claude bot.");
        if (!input.enabled || input.drafts === false || (!input.capture && data.capture)) {
          for (const row of data.entries) { delete row.generated; delete row.draftState; row.revision++; }
        }
        Object.assign(data, preferences.parse(input));
        if (!data.enabled) data.drafts = false;
      } else {
        if (!bot.enabled || !data.enabled) throw new Error("Today is off for this bot.");
        const candidate = info.candidates.find(row=>row.key===input.key && row.state==="suggested");
        if (candidate?.title) {
          if (!info.semantic || !data.capture || !bot.memoryEnabled || input.revision!==1 || data.entries.some(row=>row.key===input.key)) throw new Error("Suggestion changed. Refresh Today.");
          if (input.action==="save") {
            if (Date.parse(input.due)<=Date.now()) throw new Error("Choose a future deadline.");
            data.entries.push({key:candidate.key,title:input.title,due:input.due,agent:candidate.agent,quote:candidate.text,revision:2,source:`${candidate.agent}:${candidate.key}`});
            await this.write(bot.id,data);
          }
          recordFeedback(info,candidate.title,input.action==="save" ? input.title : undefined);
          info.candidates=info.candidates.filter(row=>row!==candidate);
          await this.persist(bot.id,info);
          return;
        }
        const entry = data.entries.find(row => row.key === input.key);
        if (input.key && (!entry || entry.revision !== input.revision)) throw new Error("This priority changed. Refresh before editing.");
        if (entry) {
          info.briefs=info.briefs.filter(row=>row.key!==entry.key);
          if (info.semantic && entry.source && (input.action==="delete" || entry.title!==input.title)) recordFeedback(info,entry.title,input.action==="save" ? input.title : undefined);
        }
        if (input.action === "delete") data.entries = data.entries.filter(row => row.key !== input.key);
        else {
          if (Date.parse(input.due) <= Date.now()) throw new Error("Choose a future deadline.");
          if (entry) Object.assign(entry, { title: input.title, due: input.due, revision: entry.revision + 1, generated: undefined, draftState: undefined });
          else data.entries.push({ key: `manual:${bot.id}:${randomUUID()}`, title: input.title, due: input.due, revision: 1 });
        }
      }
      await this.write(bot.id, data);
      await this.persist(bot.id,info);
    });
  }
  async rows(slack = false, now = Date.now()): Promise<Priority[]> {
    const hidden = await readJson(this.snoozePath, snoozes, {});
    const rows = new Map<string, Priority & { rank: number }>();
    const credentials = await this.vault?.credentials();
    const subscriptions = credentials?.slack && this.vault ? (await this.vault.state()).subscriptions : [];
    const events = slack ? {} : await new Routes(this.bots).records();
    let reviews: Awaited<ReturnType<PipelineStore["listRuns"]>> | undefined;
    const allBots = await this.bots.list();
    for (const bot of allBots) {
      const access = bot.connectors.slack;
      if (!bot.enabled || (slack && (!access?.on || !access.ownerCommands))) continue;
      const data = await this.read(bot.id);
      if (!data.enabled || (slack && !data.slack)) continue;
      const base = { botId: bot.id, name: bot.name };
      const info = slack ? emptyIntelligence() : await this.extra(bot.id);
      const helper = (title:string) => info.specialists ? recommend(bot.id,title,allBots) : undefined;
      if (info.semantic && bot.memoryEnabled && data.capture) for (const suggestion of info.candidates) {
        if (!suggestion.title || suggestion.state!=="suggested" || data.entries.some(row=>row.key===suggestion.key)) continue;
        const score = feedbackScore(info.scores,suggestion.title);
        rows.set(suggestion.key,{...base,key:suggestion.key,title:suggestion.title,quote:suggestion.text,due:suggestion.due,candidate:true,revision:1,rank:3.5-Math.max(-10,Math.min(10,score))/100,reason:score>0 ? "Suggested · similar work accepted" : score<0 ? "Suggested · lower priority from feedback" : "Possible commitment",specialist:helper(suggestion.title)});
      }
      for (const entry of data.entries) {
        if (entry.source && (!bot.memoryEnabled || !data.capture)) continue;
        const left = Date.parse(entry.due) - now;
        const draft = left > 0 && left <= day ? `I’m following up on this commitment: ${entry.title}. The deadline is ${entry.due}.` : undefined;
        const brief = info.briefs.find(row=>row.key===entry.key && row.revision===entry.revision && row.scope===scopeOf(bot,info.sources,credentials ?? {},info.scopeRevision));
        rows.set(entry.key, { ...base, refs:brief?.refs, specialist:helper(entry.title), key:entry.key, title:entry.title, revision:entry.revision, due:entry.due, draftState:slack ? undefined : entry.draftState==="ready" && !entry.generated && !brief ? "invalidated" : entry.draftState, rank: left <= 0 ? 1 : left <= day ? 0 : 4, reason: left <= 0 ? "Overdue" : left <= day ? "Due within 24 hours" : "Upcoming", draft: slack ? undefined : data.drafts ? brief?.body ?? entry.generated : draft, quote: slack ? undefined : entry.quote, source: slack ? undefined : entry.source });
      }
      for (const item of await new ItemStore(this.bots).list(bot.id)) {
        if (!isOpen(item.status)) continue;
        const key = `item:${bot.id}:${item.number}`;
        const blocked = item.status === "needs_you" || item.status === "waiting";
        rows.set(key, { ...base, key, specialist:helper(item.title), title: item.title, rank: blocked ? 2 : 5, reason: blocked ? "Waiting for input" : `Task #${item.number}` });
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
