import { it,expect,vi } from "vitest";
import { mkdtemp,rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { BotStore } from "./store";
import { ChatModels } from "./chat-model";

it("changes the next turn once without sending a prompt and refuses automation or permission-bound chats",async()=>{
  const root=await mkdtemp(join(tmpdir(),"bw-model-"));
  try {
    const store=new BotStore(root);
    const bot=await store.save({name:"Scout",purpose:"",provider:"claude",model:"primary",modeId:null,enabled:true});
    const agent={id:"chat",model:"primary",provider:"claude",metadata:{botwise:{botId:bot.id,source:"app",automation:undefined as string|undefined}},status:"idle",pendingPermissions:[] as string[],activeTurn:null};
    delete agent.metadata.botwise.automation;
    const send=vi.fn(),applyConfig=vi.fn(async({model})=>{agent.model=model});
    const host={agents:{ref:()=>({refresh:async()=>({agent}),send,applyConfig})},providers:{waitForReady:async()=>({entries:[{provider:"claude",status:"ready",models:[{id:"primary"},{id:"backup"}]}]})}} as never;
    const models=new ChatModels(store);
    const target={botId:bot.id,agentId:agent.id,expected:"primary",provider:"claude",model:"backup"};
    await models.change(host,{...target,action:"arm"});
    await models.onFailure(host,bot.id,agent.id,"pre-arm","rate_limit");
    await models.begin(bot.id,agent.id,"turn");
    await models.onFailure(host,bot.id,agent.id,"turn","other");
    expect(applyConfig).not.toHaveBeenCalled();
    await Promise.all([models.onFailure(host,bot.id,agent.id,"turn","rate_limit"),models.onFailure(host,bot.id,agent.id,"turn","rate_limit")]);
    expect(applyConfig).toHaveBeenCalledExactlyOnceWith({model:"backup"},{expectedProvider:"claude"});
    expect(send).not.toHaveBeenCalled();
    await models.change(host,{...target,action:"arm",expected:"backup",model:"primary"});
    const reopened=new ChatModels(store);
    await reopened.onFailure(host,bot.id,agent.id,"turn","rate_limit");
    expect(applyConfig).toHaveBeenCalledTimes(1);
    expect((await reopened.list(host,bot.id,agent.id)).backup).toBe("primary");
    await expect(reopened.list({agents:{ref:()=>({refresh:async()=>({agent})})}} as never,bot.id,agent.id)).rejects.toThrow(/Update Paseo/);
    await expect(models.change(host,{...target,action:"switch"})).rejects.toThrow(/changed/);
    agent.pendingPermissions.push("p");
    await expect(models.change(host,{...target,action:"switch",expected:"backup",model:"primary"})).rejects.toThrow(/idle/);
    agent.pendingPermissions=[];
    agent.metadata.botwise.automation="a";
    await expect(models.change(host,{...target,action:"switch",expected:"backup",model:"primary"})).rejects.toThrow(/interactive/);
  }finally{await rm(root,{recursive:true,force:true})}
});
