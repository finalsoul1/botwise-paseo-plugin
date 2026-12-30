import { z } from "zod";
import { createHash } from "node:crypto";
import type { Bot } from "../shared/bots";
import { topics, type Intelligence, type Sources } from "./intelligence";
import { githubRequest } from "./connectors/github";
import { jiraRequest } from "./connectors/jira";
import { accountIdentity, type Credentials } from "./connectors/vault";
import { ItemStore } from "./items";
import type { BotStore } from "./store";

export type BriefRequest = { bot:Bot; sources:Sources; title:string; conversations:Intelligence["conversations"]; credentials:Credentials };
export type Brief = { evidence:string[]; refs:string[] };
type Input = BriefRequest & { bots:BotStore; fetcher:typeof fetch; token:(auth:NonNullable<Credentials["github"]>)=>Promise<string> };
export function scopeOf(bot:Bot,sources:Sources,credentials:Credentials, revision=0) {
  const external = (kind:"github"|"jira") => [bot.connectors[kind],accountIdentity(credentials,kind),credentials.generations?.[kind]];
  return createHash("sha256").update(JSON.stringify([revision,bot.id,bot.model,bot.provider,sources,sources.conversations && bot.memoryEnabled,(sources.pulls || sources.updates) && external("github"),sources.tickets && external("jira")])).digest("hex");
}
const pull = z.object({number:z.number().positive().int(),title:z.string(),state:z.string(),merged_at:z.string().nullable().optional()});
const commit = z.object({sha:z.string().regex(/^[a-f0-9]{40}$/),commit:z.object({message:z.string()})});
const ticket = z.object({key:z.string().regex(/^[A-Z][A-Z0-9_]*-\d+$/),fields:z.object({summary:z.string(),project:z.object({key:z.string()}),status:z.object({name:z.string()}).optional()})});
export async function collectBriefing(input:Input): Promise<Brief> {
  const {bot,sources,credentials}=input;
  const signal=AbortSignal.timeout(10000);
  const fetcher:typeof fetch=(url,init)=>input.fetcher(url,{...init,redirect:"error",signal});
  const words=topics(input.title);
  const records=new Map<string,{source:string;ref:string;text:string;score:number}>();
  const gaps=new Set<string>();
  function add(source:string,ref:string,text:string) {
    const clean=text.replace(/\s+/g," ").trim().slice(0,300);
    const terms=topics(`${ref} ${clean}`);
    const score=words.filter(word=>terms.includes(word)).length;
    if (score) records.set(ref,{source,ref,text:clean,score});
  }
  async function gather(source:string,read:()=>Promise<void>) {
    try { await read(); } catch { gaps.add(`${source} unavailable`); }
  }
  if (sources.conversations && bot.memoryEnabled) {
    for (const row of input.conversations) if (row.at>Date.now()-7*86400000) add("Chat",`Chat ${row.agent.slice(0,60)} · turn ${row.turn.slice(0,60)}`,row.text);
  }
  if (sources.updates) await gather("Bot tasks",async()=>{
    const items=await new ItemStore(input.bots).list(bot.id);
    for (const item of items.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,20)) add("Task",`Task #${item.number}`,`${item.title} · ${item.status} · ${item.updatedAt} ${item.events.at(-1)?.text ?? ""}`);
  });
  const github=bot.connectors.github;
  if (sources.pulls || sources.updates) await gather("GitHub",async()=>{
    if (!github?.on || !github.repos.length || !credentials.github) throw new Error("Missing scope");
    const token=await input.token(credentials.github);
    const login=await githubRequest<{login:string}>(fetcher,token,"/user");
    if (login.data?.login.toLowerCase()!==credentials.github.login.toLowerCase()) throw new Error("Login changed");
    if (github.repos.length>3) gaps.add("GitHub limited to first three repositories");
    for (const repo of github.repos.slice(0,3)) {
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.split("/").some(part=>part==="." || part==="..")) throw new Error("Invalid repository");
      if (sources.pulls) await gather("Pull requests",async()=>{
        const response=await githubRequest(fetcher,token,`/repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=20`);
        for (const row of z.array(pull).max(20).parse(response.data)) add("PR",`${repo}#${row.number}`,`${row.merged_at ? "merged" : row.state} · ${row.title}`);
      });
      if (sources.updates) await gather("Commits",async()=>{
        const response=await githubRequest(fetcher,token,`/repos/${repo}/commits?per_page=20`);
        for (const row of z.array(commit).max(20).parse(response.data)) add("Commit",`${repo}@${row.sha.slice(0,12)}`,row.commit.message.split("\n")[0]);
      });
    }
  });
  if (sources.tickets) await gather("Jira",async()=>{
    const jira=bot.connectors.jira, auth=credentials.jira;
    if (!jira?.on || !jira.projects.length || !auth || !/^[a-z0-9-]+\.atlassian\.net$/i.test(auth.site)) throw new Error("Missing scope");
    const data=await jiraRequest(fetcher,auth,"/rest/api/3/search/jql",{method:"POST",body:{jql:`project in (${jira.projects.map(k=>`"${k}"`).join(",")}) ORDER BY updated DESC`,fields:["project","summary","status"],maxResults:20}});
    for (const row of z.object({issues:z.array(ticket).max(20)}).parse(data).issues) {
      if (jira.projects.includes(row.fields.project.key) && row.key.startsWith(`${row.fields.project.key}-`)) add("Jira",row.key,`${row.fields.summary} · ${row.fields.status?.name ?? "unknown"}`);
    }
  });
  const ranked=[...records.values()].sort((a,b)=>b.score-a.score);
  const first=new Set(ranked.map(row=>row.source));
  const selected=ranked.filter(row=>first.delete(row.source));
  const rows=[...selected,...ranked.filter(row=>!selected.includes(row))].slice(0,8);
  const evidence=rows.map((row,i)=>`[${i+1}] ${row.ref}: ${row.text}`);
  const refs=rows.map((row,i)=>`[${i+1}] ${row.ref}`);
  if (!rows.length) gaps.add("No relevant evidence found");
  return {evidence:[...evidence,...gaps],refs:[...refs,...gaps]};
}

export function validateCitations(body:string,refs:string[]) {
  const ids = new Set(refs.map(ref=>/^\[(\d+)\]/.exec(ref)?.[1]).filter(Boolean));
  const cited = [...body.matchAll(/\[(\d+)\]/g)].map(match=>match[1]);
  if ((ids.size && !cited.length) || cited.some(id=>!ids.has(id))) throw new Error("Missing or unknown briefing citation.");
}
