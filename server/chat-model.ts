import { join } from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { modelChange } from "../shared/chat-model";
import { readJson, type BotStore } from "./store";
import { ownerStarted } from "./approvals";
import { binding } from "./hooks";
import { providerOptions } from "./providers";

type Host = PluginHandlerContext["paseo"];
type Change = z.infer<typeof modelChange>;
const rules = z.array(modelChange.extend({action:z.literal("arm"),turn:z.string().nullable(),seen:z.array(z.string()).max(100)})).max(100);
// Host capability introduced after the minimum plugin SDK. Never emulate it with a send.
type Configurable = { applyConfig?(patch:{model:string}, options:{expectedProvider:string}):Promise<unknown> };
export class ChatModels {
  constructor(private readonly bots:BotStore) {}
  private path(id:string) { return join(this.bots.dir(id),"chat-models.json"); }
  private read(id:string) { return readJson(this.path(id),rules,[]); }
  private async inspect(host:Host,botId:string,agentId:string) {
    const bot=await this.bots.get(botId);
    const ref=host.agents.ref(agentId);
    const agent=(await ref.refresh())?.agent;
    const owner=binding(agent?.metadata);
    if (!bot.enabled || !agent || agent.id!==agentId || agent.archivedAt || agent.background || owner?.botId!==botId || !ownerStarted(owner,agent.metadata)) throw new Error("Select an interactive owner chat for this bot.");
    if (agent.activeTurn || agent.nextTurnPending || agent.pendingPermissions.length || !["idle","error"].includes(agent.status)) throw new Error("Wait for an idle chat with no pending approvals.");
    const handle=ref as typeof ref & Configurable;
    if (!handle.applyConfig) throw new Error("Update Paseo to change a chat model.");
    return {handle,provider:agent.provider,model:agent.model ?? null};
  }
  async list(host:Host,botId:string,agentId:string) {
    const {provider,model}=await this.inspect(host,botId,agentId);
    const options=providerOptions(await host.providers.waitForReady()).find(row=>row.supported && row.id===provider)?.models ?? [];
    const rule=(await this.read(botId)).find(row=>row.agentId===agentId && row.expected===model && row.provider===provider);
    return {provider,model,options,backup:rule?.model ?? null,notice:null as string|null};
  }
  private async perform(host:Host,input:Change) {
    const {agentId,botId,expected,provider,model}=input;
    const available=providerOptions(await host.providers.waitForReady()).find(row=>row.supported && row.id===provider);
    if (input.action!=="clear" && (!available?.models.some(row=>row.id===model) || model===expected)) throw new Error("Choose another available model from the same provider.");
    const current=await this.inspect(host,botId,agentId);
    if (current.provider!==provider || current.model!==expected) throw new Error("Chat model changed. Refresh before switching.");
    const saved=await this.read(botId);
    const next=saved.filter(row=>row.agentId!==agentId);
    if (input.action==="arm") next.push({...input,action:"arm",turn:null,seen:[]});
    // Consume consent before the host call. An unknown result must not trigger another switch.
    await this.bots.writeAtomic(this.path(botId),JSON.stringify(rules.parse(next)),0o600);
    if (input.action!=="switch") return;
    await current.handle.applyConfig!({model},{expectedProvider:provider});
    const verified=await this.inspect(host,botId,agentId);
    if (verified.model!==model || verified.provider!==provider) throw new Error("Model switch not confirmed. Check the chat before trying again.");
  }
  change(host:Host,input:Change) { return this.bots.serialize(()=>this.perform(host,input)); }
  async begin(botId:string,agentId:string,turnId:string) {
    await this.bots.serialize(async()=>{
      const saved=await this.read(botId);
      const rule=saved.find(row=>row.agentId===agentId && row.botId===botId);
      if (!rule || rule.seen.includes(turnId)) return;
      rule.turn=turnId;
      rule.seen=[turnId,...rule.seen].slice(0,100);
      await this.bots.writeAtomic(this.path(botId),JSON.stringify(rules.parse(saved)),0o600);
    });
  }
  async onFailure(host:Host,botId:string,agentId:string,turnId:string,code?:string) {
    if (code!=="rate_limit" || !turnId) return;
    await this.bots.serialize(async()=>{
      const rule=(await this.read(botId)).find(row=>row.agentId===agentId && row.botId===botId && row.turn===turnId);
      if (rule) await this.perform(host,{...rule,action:"switch"});
    });
  }
}
