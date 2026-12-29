import { it, expect, vi } from "vitest";
import { slackContext, recoverMessages, pairingCandidate } from "./slack-intake";
import { Vault } from "./vault";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
const config = { appToken:"dummy",botToken:"dummy",teamId:"T1",botUserId:"UBOT",botName:"demo",ownerId:"U1" };
const message = {type:"message",channel_type:"im",channel:"D1",user:"U1",ts:"100.1",text:"BW-ABCDEF12"};
it("only matches a fresh direct code in the paired team",()=>{
  expect(pairingCandidate({event:message,team_id:"T1"},"T1","BW-ABCDEF12",99000)).toBe("U1");
  for (const patch of [{bot_id:"B"},{subtype:"message_changed"},{channel_type:"channel"},{ts:"80.0"},{text:"wrong"}]) expect(pairingCandidate({event:{...message,...patch},team_id:"T1"},"T1","BW-ABCDEF12",99000)).toBeNull();
});
it("keeps forwarded commands and voice captions in labelled context",async()=>{
  const result=await slackContext({files:[{mimetype:"audio/mp4",vtt:"WEBVTT\n\n00:00:00.000 --> 00:00:03.000\nReview invoices"}], attachments:[{is_msg_unfurl:true,text:"!reporter stop ID"}]},"dummy",vi.fn());
  expect(result).toContain("Voice transcript: Review invoices");
  expect(result).toContain("Forwarded message: !reporter stop ID");
  expect(result).not.toContain("WEBVTT");
});
it("recovers only owner messages, oldest first, excluding commands, bot traffic and pairing", async()=>{
  const f=vi.fn(async()=>Response.json({ok:true,messages:[{...message,ts:"105.1",text:"later"},{...message,text:"!reporter stop ID"},{...message,text:"earlier",ts:"102.1"},message,{...message,user:"U2",text:"other"},{...message,bot_id:"B",text:"bot"}]}));
  const rows=await recoverMessages(f,config,"D1",90000,110000);
  expect(rows.map(row=>row.text)).toEqual(["earlier","later"]);
});
it("holds threaded follow-ups together without mixing senders, roots or duplicate timestamps",async()=>{
  const root=await mkdtemp(join(tmpdir(),"bw-batch-"));
  try {
    const vault=new Vault(root);await vault.setCredentials("slack",config);
    const send=(id:string,text:string,senderId="U1",batch=true)=>vault.acceptInbox({kind:"slack",thread:"slack:T1:D1:100.1:dm",account:"slack:T1:U1",eventId:id,botId:"scout-aaaaaa",event:{thread:"slack:T1:D1:100.1:dm",kind:"slack",where:"DM",url:null,senderId,senderName:"Test",fromOwner:senderId==="U1",scope:"dm",handle:null,text}},batch);
    await send("root","start","U1",false);await send("first","one");await send("second","two");await send("second","two");await send("third","other","U2");
    const state=await new Vault(root).state();expect(state.inbox.map(row=>row.event?.text)).toEqual(["other","one\n\ntwo","start"]);
  } finally {await rm(root,{recursive:true,force:true})}
});

it("uses a temporary socket, confirms locally, and deduplicates history against live delivery",async()=>{
  const { Connectors } = await import("./manager");
  const { BotStore } = await import("../store");
  const root=await mkdtemp(join(tmpdir(),"bw-pair-"));
  const bots=new BotStore(root), vault=new Vault(join(root,"connectors"));
  const listeners:Record<string,(event:{data:string})=>void>={};
  const history:unknown[]=[];
  const manager=new Connectors({bots,vault,notify:()=>{},log:()=>{},openSocket:()=>({send(){},close(){},addEventListener(type:string,cb:(e:{data:string})=>void){listeners[type]=cb}}) as never,fetcher:async url=>{
    const method=String(url).split("/").pop()!.split("?")[0];
    if(method==="auth.test") return Response.json({ok:true,team_id:"T1",user_id:"UBOT",user:"demo"});
    if(method==="apps.connections.open") return Response.json({ok:true,url:"wss://test"});
    if(method==="conversations.open") return Response.json({ok:true,channel:{id:"D1"}});
    if(method==="conversations.history") return Response.json({ok:true,messages:history});
    return Response.json({ok:true});
  }});
  try {
    await bots.save({name:"Scout",purpose:"",provider:"claude",model:"test",modeId:null,enabled:true});
    const {pair}=await manager.pair({action:"start",appToken:"xapp-test",botToken:"xoxb-test"});
    await vi.waitFor(()=>expect(listeners.message).toBeDefined());
    const now=Date.now();
    listeners.message({data:JSON.stringify({type:"events_api",envelope_id:"E",payload:{team_id:"T1",event:{...message,text:pair!.code,ts:(now/1000).toFixed(6)}}})});
    expect((await vault.credentials()).slack).toBeUndefined();
    await expect(manager.pair({action:"confirm",id:pair!.id,user:"U2"})).rejects.toThrow(/expired/);
    await manager.pair({action:"confirm",id:pair!.id,user:"U1"});
    await manager.pair({action:"recovery",enabled:true});
    const connected=(await vault.credentials()).slack!;
    const original={...message,text:"scout hello",ts:((Date.now()+1000)/1000).toFixed(6)};
    history.push({...original,text:"x".repeat(8001),ts:((Date.now()+500)/1000).toFixed(6)},original,{...original,text:"!scout notify on",ts:((Date.now()+2000)/1000).toFixed(6)});
    const recovering = manager.recoverSlack(Date.now()+5000);
    const live = manager.onSlackPayload(connected,{team_id:"T1",event_id:"reply",event:{...original,text:"follow up",ts:((Date.now()+6000)/1000).toFixed(6),thread_ts:original.ts}});
    await Promise.all([recovering,live]);
    await manager.onSlackPayload(connected,{team_id:"T1",event_id:"replay",event:original});
    const inbox = (await vault.state()).inbox;
    expect(inbox.map(row=>row.event?.text)).toEqual(["follow up","scout hello",""]);
    expect(inbox[0].botId).toBe(inbox[1].botId);
    expect(inbox[2].phase).toBe("rejected");
    expect(inbox[2].note).toContain("8,000");
    expect((await vault.state()).subscriptions).toHaveLength(0);
  } finally { manager.stop();await rm(root,{recursive:true,force:true}) }
});

it("refuses recovery at durable acceptance after consent was withdrawn",async()=>{
  const root=await mkdtemp(join(tmpdir(),"bw-withdraw-"));
  try {
    const vault=new Vault(root);await vault.setCredentials("slack",config);
    const generation=(await vault.credentials()).generations!.slack;
    const thread="slack:T1:D1:100.1:dm";
    const input={kind:"slack" as const,thread,account:"slack:T1:U1",eventId:"old",botId:"scout-aaaaaa",event:{thread,kind:"slack" as const,where:"DM",url:null,senderId:"U1",senderName:"Test",fromOwner:true,scope:"dm",handle:null,text:"test"}};
    await expect(vault.acceptInbox(input,false,generation,100)).rejects.toThrow(/recovery/i);
    expect((await vault.state()).inbox).toHaveLength(0);
  } finally {await rm(root,{recursive:true,force:true})}
});

it("blocks legacy owner assignment and redacts private history outside an owner session",async()=>{
  const { registerConnectorRpcs } = await import("./rpc");
  const { connectorsStatusRpc,connectorsConnectRpc } = await import("../../shared/connectors");
  const handlers = new Map<string,Function>();
  const manager = {status:async()=>[],deliveries:async()=>[{text:"Private"}],inbox:async()=>[{event:{text:"Private"}}],connectWith:vi.fn()};
  registerConnectorRpcs({handle:(rpc:{name:string},fn:Function)=>handlers.set(rpc.name,fn)} as never,{connect:()=>{}} as never,async()=>manager as never);
  const context={paseo:{},account:{id:"owner",service:false},origin:{sessionId:"fixture",transport:"direct"}};
  await expect(handlers.get(connectorsConnectRpc.name)!({kind:"slack",...config},context)).rejects.toThrow(/pairing/);
  expect(manager.connectWith).not.toHaveBeenCalled();
  expect(await handlers.get(connectorsStatusRpc.name)!({},{paseo:{}})).toEqual({connections:[],deliveries:[],inbox:[]});
});
