import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BotStore } from "./store";
import { Priorities } from "./proactivity";
import { classifyResult, feedbackScore, learn, recommend } from "./intelligence";
import type { Bot } from "../shared/bots";
let bots: BotStore, service: Priorities, a: Bot, b: Bot;
const input={purpose:"Release planning",provider:"claude",model:"test",modeId:null,enabled:true,memoryEnabled:true};
const enable = (botId:string) => service.apply({action:"settings",botId,enabled:true,capture:true,semantic:true,specialists:true,slack:false});
const send=(bot:Bot,text:string,id="m")=>service.capture(bot.id,"agent-"+bot.id,"turn",{type:"user_message",text,author:{accountId:"owner"},clientMessageId:id},id);
beforeEach(async()=>{
  bots=new BotStore(await mkdtemp(join(tmpdir(),"bw-intelligence-")));
  a=await bots.save({...input,name:"Reporter"});
  b=await bots.save({...input,name:"Reviewer",purpose:"Review payment migration risks"});
  service=new Priorities(bots);
});
afterEach(async()=>{await rm(bots.root,{recursive:true,force:true})});
it("keeps simultaneous capture and changes isolated to the source bot",async()=>{
  await Promise.all([enable(a.id),enable(b.id)]);
  await Promise.all([send(a,"I'll review payment migration by Friday"),send(b,"I'll review payment migration by Friday")]);
  expect(await service.rows()).toHaveLength(2);
  await send(a,"Cancel it","cancel");
  expect((await service.rows()).map(row=>row.botId)).toEqual([b.id]);
});
it("keeps implied work private until accepted and learns from a correction",async()=>{
  await enable(a.id);
  const text="The board expects the payment migration notes from me on Friday";
  await send(a,text);await send(a,text);
  const infer=vi.fn(async()=>JSON.stringify({title:"Prepare payment migration notes",evidence:"expects the payment migration notes from me",when:"Friday"}));
  await service.infer(a.id,infer);
  await service.infer(a.id,infer);
  expect(infer).toHaveBeenCalledOnce();
  const [row]=await service.rows();
  expect(row).toMatchObject({candidate:true, specialist:{id:b.id},quote:text});
  expect(row.draft).toBeUndefined();
  expect(await service.rows(true)).toEqual([]);
  await service.apply({action:"save",botId:a.id,title:"Explain billing status",due:row.due!,key:row.key,revision:row.revision});
  expect((await service.rows())[0].candidate).not.toBe(true);
  expect((await service.settings()).find(row=>row.id===a.id)?.feedbackCount).toBe(1);
  expect((await service.settings()).find(row=>row.id===b.id)?.feedbackCount).toBe(0);
});
it("requires real evidence and an exact date phrase, not invented dates",()=>{
  const text="I owe the team a review";
  expect(classifyResult(JSON.stringify({title:"Review",evidence:"invented",when:null}),text,new Date())).toBeNull();
  expect(classifyResult(JSON.stringify({title:"Review",evidence:text,when:"Friday"}),text,new Date())?.due).toBeUndefined();
  expect(classifyResult('{"title":"Review","evidence":"I owe","when":null,"action":"launch"}',text,new Date())).toBeNull();
});
it("adapts only related suggestions and does not match paused or ambiguous specialists",()=>{
  const scores=learn({},"payment migration",-1);
  expect(feedbackScore(scores,"payment notes")).toBeLessThan(0);
  expect(feedbackScore(scores,"design review")).toBe(0);
  expect(recommend(a.id,"payment migration",[a,{...b,enabled:false}])).toBeUndefined();
  expect(recommend(a.id,"payment migration",[a,b,{...b,id:"other-aaaaaa"}])).toBeUndefined();
});

it("ranks future related suggestions after acceptance, dismissal and reset",async()=>{
  await enable(a.id);
  const suggest=async(title:string,n:string)=>{
    const text=`The group expects ${title} from me`;
    await send(a,text,n);
    await service.infer(a.id,async()=>JSON.stringify({title,evidence:text,when:null}));
    return (await service.rows()).find(row=>row.title===title)!;
  };
  const positive=await suggest("migration plan","p");
  await service.apply({action:"save",botId:a.id,key:positive.key,revision:1,title:positive.title,due:"2035-01-01T12:00:00.000Z"});
  const negative=await suggest("billing report","n");
  await service.apply({action:"delete",botId:a.id,key:negative.key,revision:1});
  await suggest("billing issues","b");await suggest("migration update","m");
  expect((await service.rows()).filter(row=>row.candidate).map(row=>row.title)).toEqual(["migration update","billing issues"]);
  await service.apply({action:"resetFeedback",botId:a.id});
  expect((await service.rows()).filter(row=>row.candidate).every(row=>row.reason==="Possible commitment")).toBe(true);
});
it("selects scoped evidence, labels missing sources and drops a revoked briefing before the model call",async()=>{
  const { collectBriefing }=await import("./briefing");
  const { Vault }=await import("./connectors/vault");
  const vault=new Vault(join(bots.root,"connectors"));
  await vault.setCredentials("github",{mode:"token",token:"dummy",login:"owner"});
  await vault.setCredentials("jira",{site:"example.atlassian.net",name:"Fixture",accountId:"test",email:"fixture@example.test",token:"dummy"});
  const bot=await bots.patch(a.id,{connectors:{github:{on:true,handle:"reporter",repos:["example/site"]},jira:{on:true,handle:"reporter",projects:["PAY"]}}});
  const sources={pulls:true,tickets:true,updates:true,conversations:true};
  const settings={action:"settings" as const,botId:a.id,enabled:true,drafts:true,capture:true,slack:false,sources};
  const fetcher:typeof fetch=async url=>{
    const u=String(url);
    if(u.endsWith("/user"))return Response.json({login:"owner"});
    if(u.includes("/pulls?"))return Response.json([{number:12,title:"Payment migration",state:"open"},{number:14,title:"Kitchen docs",state:"open"}]);
    if(u.includes("/commits?"))return Response.json([{sha:"a".repeat(40),commit:{message:"Payment migration cleanup"}}]);
    if(u.includes("search/jql"))return Response.json({issues:[{key:"PAY-12",fields:{summary:"Payment rollout",status:{name:"Open"},project:{key:"PAY"}}},{key:"OTHER-1",fields:{summary:"Payment secret",project:{key:"OTHER"}}}]});
    throw new Error("unexpected source");
  };
  const get=async()=>collectBriefing({bot,sources,title:"Payment migration",conversations:[{agent:"abc",turn:"t",text:"Payment readiness",at:Date.now()}],bots,credentials:await vault.credentials(),fetcher,token:async()=>"dummy"});
  const result=await get();
  expect(result.evidence.join(" ")).toContain("Payment readiness");
  expect(result.evidence.join(" ")).toContain("Payment migration cleanup");
  expect(result.evidence.join(" ")).toContain("PAY-12");
  expect(result.evidence.join(" ")).toContain("example/site#12");
  expect(JSON.stringify(result)).not.toMatch(/secret|Kitchen|dummy/);
  const scoped=new Priorities(bots,vault,async()=>{await scoped.apply({...settings,sources:{...sources,pulls:false}});return result});
  await scoped.apply(settings);
  await scoped.apply({action:"save",botId:a.id,title:"Payment migration",due:new Date(Date.now()+600000).toISOString()});
  const generate=vi.fn(async()=>"stale");
  await scoped.draft(a.id,generate);
  expect(generate).not.toHaveBeenCalled();
});

it("shares a bounded daily budget, leaving draft capacity across a restart",async()=>{
  const infer=vi.fn(async()=>"null");
  for (const bot of [a,b]) {
    await enable(bot.id);
    for (let i=0;i<4;i++) await send(bot,`The committee needs report ${i} from me`,String(i));
  }
  for(let i=0;i<4;i++) await Promise.all([service.infer(a.id,infer),service.infer(b.id,infer)]);
  expect(infer).toHaveBeenCalledTimes(5);
  const reopened=new Priorities(new BotStore(bots.root));
  await reopened.infer(a.id,infer);
  expect(infer).toHaveBeenCalledTimes(5);
  await reopened.apply({action:"settings",botId:b.id,enabled:true,capture:true,slack:false,drafts:true});
  const generate=vi.fn(async()=>"Draft");
  await reopened.apply({action:"save",botId:b.id,title:"Brief",due:new Date(Date.now()+3600000).toISOString()});
  await reopened.draft(b.id,generate);
  expect(generate).toHaveBeenCalledOnce();
});

it("shows scoped references privately and clears context when the source is removed",async()=>{
  const sources={pulls:false,tickets:false,updates:true,conversations:false};
  const settings={action:"settings" as const,botId:a.id,enabled:true,drafts:true,capture:true,slack:true,sources};
  const scoped=new Priorities(bots,undefined,async()=>({evidence:["[1] Task #3: Migration done"],refs:["[1] Task #3"]}));
  await scoped.apply(settings);
  await scoped.apply({action:"save",botId:a.id,title:"Migration brief",due:new Date(Date.now()+3600000).toISOString()});
  await scoped.draft(a.id,async input=>{expect(input.evidence).toEqual(["[1] Task #3: Migration done"]);return "Completed [1]"});
  expect((await scoped.rows())[0]).toMatchObject({draft:"Completed [1]",refs:["[1] Task #3"]});
  await scoped.apply({...settings,sources:{...sources,updates:false}});
  expect(JSON.stringify(await scoped.rows())).not.toContain("Completed");
});

it("keeps a second bot's conversation out of the briefing and names unavailable services",async()=>{
  const {collectBriefing}=await import("./briefing");
  const sources={pulls:true,tickets:true,updates:true,conversations:true};
  for (const bot of [a,b]) await service.apply({action:"settings",botId:bot.id,enabled:true,capture:true,drafts:true,sources,slack:false});
  await send(b,"Migration from private specialist");
  await send(a,"Migration needs board approval");
  await service.apply({action:"save",botId:a.id,title:"Migration",due:new Date(Date.now()+3600000).toISOString()});
  const fixture=new Priorities(bots,undefined,request=>collectBriefing({...request,fetcher:vi.fn(),token:vi.fn(),bots}));
  await fixture.draft(a.id,async({evidence})=>{
    expect(evidence?.join(" ")).toContain("board approval");
    expect(evidence?.join(" ")).not.toContain("private specialist");
    expect(evidence).toContain("GitHub unavailable");
    expect(evidence).toContain("Jira unavailable");
    return "Check approvals [1]";
  });
  await fixture.apply({action:"settings",botId:a.id,enabled:true,capture:true,drafts:true,sources:{...sources,conversations:false},slack:false});
  expect(JSON.stringify(await fixture.rows())).not.toContain("Check approvals");
});

it("rejects stale consent snapshots without restoring chat access",async()=>{
  const settings={action:"settings" as const,botId:a.id,enabled:true,capture:true,slack:false,drafts:true};
  const sources={pulls:false,updates:false,conversations:true,tickets:false};
  await service.apply({...settings,sources});
  const revision=(await service.settings()).find(row=>row.id===a.id)!.settingsRevision;
  await service.apply({...settings,expectedRevision:revision,sources:{...sources,conversations:false}});
  await expect(service.apply({...settings,expectedRevision:revision,sources:{...sources,tickets:true}})).rejects.toThrow(/changed/);
  expect((await service.settings()).find(row=>row.id===a.id)?.sources.conversations).toBe(false);
});
it("does not return a previous briefing when connector access is restored",async()=>{
  const connectors={github:{on:true,handle:"a",repos:["example/site"]}};
  await bots.patch(a.id,{connectors});
  const scoped=new Priorities(bots,undefined,async()=>({evidence:["[1] example/site#1: migration"],refs:["[1] example/site#1"]}));
  await scoped.apply({action:"settings",botId:a.id,enabled:true,drafts:true,capture:true,slack:false,sources:{pulls:true,tickets:false,updates:false,conversations:false}});
  await scoped.apply({action:"save",botId:a.id,title:"Migration",due:new Date(Date.now()+3600000).toISOString()});
  await scoped.draft(a.id,async()=>"Private [1]");
  await bots.patch(a.id,{connectors:{}});
  await bots.patch(a.id,{connectors});
  expect((await scoped.rows())[0].draft).toBeUndefined();
});
it("never publishes private suggestions or references to an eligible Slack Home",async()=>{
  await bots.patch(a.id,{connectors:{slack:{on:true,ownerCommands:true,channels:[],handle:"test"}}});
  const scoped=new Priorities(bots,undefined,async()=>({evidence:["[1] private note"],refs:["[1] private note"]}));
  await scoped.apply({action:"settings",botId:a.id,enabled:true,capture:true,semantic:true,slack:true,drafts:true,sources:{pulls:false,tickets:false,updates:true,conversations:false}});
  await send(a,"The team expects secret material from me");
  await scoped.infer(a.id,async()=>JSON.stringify({title:"secret proposal",evidence:"secret material",when:null}));
  await scoped.apply({action:"save",botId:a.id,title:"Permitted",due:new Date(Date.now()+3600000).toISOString()});
  await scoped.draft(a.id,async()=>"Private briefing [1]");
  expect(await scoped.rows()).toHaveLength(2);
  const visible=await scoped.rows(true);
  expect(visible.map(row=>row.title)).toEqual(["Permitted"]);
  expect(JSON.stringify(visible)).not.toMatch(/secret|private/i);
});
it("rejects missing and invented references",async()=>{
  const { validateCitations }=await import("./briefing");
  expect(()=>validateCitations("Claim [8]",["[1] task"])).toThrow(/citation/);
  expect(()=>validateCitations("Claim",["[1] task"])).toThrow(/citation/);
  expect(()=>validateCitations("Claim [1]",["[1] task"])).not.toThrow();
});

it("retains consumed identities but frees capacity after interrupted classification",async()=>{
  await enable(a.id);
  const {readFile,writeFile}=await import("node:fs/promises");
  const path=join(bots.dir(a.id),"intelligence.json");
  const stored=JSON.parse(await readFile(path,"utf8"));
  stored.candidates=Array.from({length:50},(_,i)=>({key:`failed-${i}`,agent:"a",text:"synthetic input",at:1,state:i%2 ? "failed" : "claimed"}));
  stored.seen=stored.candidates.map((row:{key:string})=>row.key);
  await writeFile(path,JSON.stringify(stored));
  await send(a,"Team expects the migration notes");
  const current=JSON.parse(await readFile(path,"utf8"));
  expect(current.candidates).toHaveLength(1);
  expect(current.seen).toContain("failed-1");
});
