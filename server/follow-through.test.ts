import { expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { BotStore } from "./store";
import { Priorities } from "./proactivity";
import { deadline } from "./deadlines";

it("resolves local weekdays and times without rolling invalid dates",()=>{
  const now = new Date(2026,11,30,9);
  expect(deadline("Friday",now)).toBe(new Date(2027,0,1,17).toISOString());
  expect(deadline("tomorrow at 3:15 pm",now)).toBe(new Date(2026,11,31,15,15).toISOString());
  expect(deadline("January 5",now)).toBe(new Date(2027,0,5,17).toISOString());
  expect(deadline("2027-02-30",now)).toBeNull();
  expect(deadline("someday",now)).toBeNull();
});
it("corrects and cancels only a unique same-chat commitment and discards stale AI output",async()=>{
  const root=await mkdtemp(join(tmpdir(),"bw-deadlines-"));
  try {
    const bots=new BotStore(root),s=new Priorities(bots);
    const bot=await bots.save({name:"Test",purpose:"",provider:"claude",model:"test",modeId:null,enabled:true,memoryEnabled:true});
    await s.apply({action:"settings",botId:bot.id,enabled:true,capture:true,slack:false,drafts:true});
    let n=0;
    const send=(text:string,agent="a")=>s.capture(bot.id,agent,String(++n),{type:"user_message",text,author:{accountId:"owner"},clientMessageId:String(n)},String(n));
    await send("I'll send notes by Friday");
    await send("Actually, move it to tomorrow at 9 am");
    expect(await s.rows()).toMatchObject([{title:"send notes",revision:2}]);
    await send("Cancel it","different");
    expect(await s.rows()).toHaveLength(1);
    await send("I will send notes by tomorrow at 8am");
    expect(await s.rows()).toHaveLength(1);
    await send("I'll book tickets by Monday");
    await send("Cancel it");
    expect(await s.rows()).toHaveLength(2);
    await send("Cancel book tickets");
    const now=Date.parse((await s.rows())[0].due!)-60000;
    await s.draft(bot.id,async()=>{await send("Cancel send notes");return "obsolete"},now);
    expect(await s.rows()).toEqual([]);
    await send("I have a leadership meeting on Friday.");
    await send("Actually, Monday instead.");
    expect(await s.rows()).toMatchObject([{title:"Prepare for leadership meeting",revision:2}]);
    await send("Cancel leadership meeting");
    expect(await s.rows()).toEqual([]);
  } finally {await rm(root,{recursive:true,force:true})}
});

it("claims a private draft once, keeps it after restart and never projects its body to Slack",async()=>{
  const root=await mkdtemp(join(tmpdir(),"bw-draft-"));
  try {
    const bots=new BotStore(root),s=new Priorities(bots);
    const bot=await bots.save({name:"Test",purpose:"",provider:"claude",model:"test",modeId:null,enabled:true,memoryEnabled:true});
    await bots.patch(bot.id,{connectors:{slack:{on:true,ownerCommands:true,channels:[],handle:"test"}}});
    await s.apply({action:"settings",botId:bot.id,enabled:true,capture:true,slack:true,drafts:true});
    await s.apply({action:"save",botId:bot.id,title:"Write release note",due:new Date(Date.now()+3600000).toISOString()});
    let calls=0;
    const generate=async()=>{calls++;return "Private draft content"};
    await Promise.all([s.draft(bot.id,generate),s.draft(bot.id,generate)]);
    const reopened=new Priorities(new BotStore(root));
    await reopened.draft(bot.id,generate);
    expect(calls).toBe(1);
    expect((await reopened.rows())[0].draft).toBe("Private draft content");
    expect(JSON.stringify(await reopened.rows(true))).not.toContain("Private draft content");
  } finally {await rm(root,{recursive:true,force:true})}
});

it("does not leak malformed provider output through diagnostic text",async()=>{
  const { decodeDraft }=await import("./drafts");
  expect(()=>decodeDraft("Private draft contents")).toThrow(/^Claude returned an invalid draft\.$/);
  expect(decodeDraft(JSON.stringify({is_error:false,result:"Ready"}))).toBe("Ready");
});
