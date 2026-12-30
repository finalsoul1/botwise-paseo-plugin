import { z } from "zod";
import type { Bot } from "../shared/bots";
import { deadline } from "./deadlines";

const stop = new Set("the for and are you our with this that have from will your need send make prepare about before after meeting notes today tomorrow friday monday tuesday wednesday thursday saturday sunday".split(" "));
export function topics(text: string) {
  return [...new Set(text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}-]{2,47}/gu) ?? [])].filter(word => !stop.has(word) && !Object.hasOwn(Object.prototype, word)).slice(0, 20);
}
export type Scores = Record<string, number>;
export function learn(previous: Scores, title: string, delta: 1 | -1): Scores {
  const scores = new Map(Object.entries(previous));
  for (const word of topics(title)) {
    const value = Math.max(-5, Math.min(5, (scores.get(word) ?? 0) + delta));
    scores.delete(word);
    if (value) scores.set(word, value);
  }
  return Object.fromEntries([...scores].slice(-200));
}
export function feedbackScore(scores: Scores, title: string) {
  return topics(title).reduce((sum, word) => sum + (scores[word] ?? 0), 0);
}
export function recommend(source: string, title: string, bots: Bot[]) {
  const words = topics(title);
  const candidates = bots.filter(bot => bot.enabled && bot.id !== source).map(bot => {
    const expertise = topics(`${bot.name} ${bot.delegationNote} ${bot.purpose}`);
    return { id:bot.id, name:bot.name, matches:words.filter(word=>expertise.includes(word)) };
  }).sort((a,b)=>b.matches.length-a.matches.length);
  const best = candidates[0];
  if (!best?.matches.length || best.matches.length === candidates[1]?.matches.length) return undefined;
  return best;
}

const inference = z.object({ title:z.string().trim().min(1).max(120), evidence:z.string().trim().min(5).max(300), when:z.string().trim().min(2).max(80).nullable() }).strict();
export function classifyResult(raw:string, text:string, at:Date) {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  if (value === null) return null;
  const parsed = inference.safeParse(value);
  if (!parsed.success || !text.includes(parsed.data.evidence)) return null;
  const { title, when } = parsed.data;
  const due = when && text.includes(when) ? deadline(when, at) : null;
  return { title, due:due && Date.parse(due)>+at ? due : undefined };
}

import { sourceSettings as sources } from "../shared/proactivity";
export type Sources = z.infer<typeof sources>;
const candidate = z.object({ key:z.string(), agent:z.string(), text:z.string().max(300), at:z.number(), claimedAt:z.number().optional(), state:z.enum(["waiting","claimed","suggested","failed"]), title:z.string().optional(), due:z.string().datetime().optional() });
export const intelligence = z.object({
  revision:z.number().int().nonnegative().default(0), scopeRevision:z.number().int().nonnegative().default(0),
  version:z.literal(1), semantic:z.boolean(), specialists:z.boolean(), sources,
  epoch:z.number().int().nonnegative(), scores:z.record(z.string(),z.number().int().min(-5).max(5)), feedbackCount:z.number().int().nonnegative(),
  candidates:z.array(candidate).max(50), seen:z.array(z.string()).max(500),
  conversations:z.array(z.object({agent:z.string(),turn:z.string(),text:z.string().max(300),at:z.number()})).max(50),
  briefs:z.array(z.object({key:z.string(),revision:z.number(),scope:z.string(),body:z.string().max(8000),refs:z.array(z.string().max(500)).max(12)})).max(100),
});
export type Intelligence = z.infer<typeof intelligence>;
export const noSources: Sources = {pulls:false,tickets:false,conversations:false,updates:false};
export function emptyIntelligence(): Intelligence {
  return { version:1,revision:0,scopeRevision:0, semantic:false, specialists:false, sources:{...noSources}, epoch:0, scores:{}, feedbackCount:0, candidates:[], seen:[], conversations:[], briefs:[] };
}
export function recordFeedback(state: Intelligence, oldTitle:string, accepted?:string) {
  if (oldTitle !== accepted) state.scores = learn(state.scores,oldTitle,-1);
  if (accepted) state.scores = learn(state.scores,accepted,1);
  state.feedbackCount++;
}
export function parseIntelligence(value:unknown) { return intelligence.parse(value); }
