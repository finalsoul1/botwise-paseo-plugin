import { beforeEach, afterEach, it, expect } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BotStore } from "./store";
import { AutomationStore, afterDue, dispatchFingerprint } from "./automations";
import { readChecks, specialist, Routes } from "./observation-routing";
import { pipelineDefinitionSchema } from "../shared/pipelines";
import type { Automation } from "../shared/items";
let bots: BotStore, store: AutomationStore, id: string, row: Automation;
const watch = { repo: "acme/site", number: 1, workflow: null };
const slot = (i: number) => new Date(Date.UTC(2030,0,1,i)).toISOString();
const attempt = (i: number) => ({ at: slot(i), status: "running" as const, agentId: "agent", note: null });
beforeEach(async () => {
  bots = new BotStore(await mkdtemp(join(tmpdir(), "bw-watch-")));
  id = (await bots.save({ name: "Report", purpose: "Test", enabled: true, provider: "claude", model: "test", modeId: null })).id;
  await bots.patch(id, { connectors: { github: { on: true, repos: [watch.repo], handle: "report" } } });
  store = new AutomationStore(bots);
  row = await store.create(id, { name: "Check", prompt: "Review", schedule: { kind: "daily", time: "09:00", day: 1, cron: "" }, runIn: "background", active: true, watch }, new Date(slot(0)));
});
afterEach(async () => rm(bots.root, { recursive: true, force: true }));
it("does not wake dependents on baseline, unchanged, replay or overlapping observations", async () => {
  const run = async (i: number, key: string) => {
    const current = (await store.list(id))[0];
    return store.admit(id, row.id, slot(i), attempt(i), [], dispatchFingerprint(current), { key, generation: "account", failed: false });
  };
  expect((await run(1,"a")).admitted).toBe(false);
  expect((await run(2,"a")).admitted).toBe(false);
  expect(afterDue({ ...row, after: [row.id] }, await store.list(id))).toBeNull();
  expect((await Promise.all([run(3,"b"),run(3,"b")])).filter(r=>r.admitted)).toHaveLength(1);
  expect((await run(4,"c")).admitted).toBe(false);
  await store.completeTurn(id,row.id,slot(3),"agent","turn","succeeded",null);
  expect((await run(5,"b")).admitted).toBe(false);
  expect((await run(6,"c")).admitted).toBe(true);
});
it("backs off transient errors, persists pause and refuses blind resume", async () => {
  for (let i=1;i<=5;i++) {
    const current = (await store.list(id))[0];
    await store.admit(id,row.id,slot(i),attempt(i),[],dispatchFingerprint(current),{ error: "transient" });
    if (i===3) expect((await store.list(id))[0].health?.until).toBe("2030-01-01T03:30:00.000Z");
  }
  const saved = (await new AutomationStore(bots).list(id))[0];
  expect(saved.active).toBe(false);
  await expect(store.update(id,row.id,{active:true})).rejects.toThrow(/probe/);
  await expect(store.reviewed(id,row.id,JSON.stringify(saved),"resume")).rejects.toThrow(/probe/);
});
it("requires complete GitHub evidence, rejects head changes and ignores ordering", async () => {
  const read = (count: number, reverse: boolean, drift = false) => {
    let n = 0;
    const fetcher: typeof fetch = async url => {
      if (String(url).includes("pulls/")) return Response.json({ head: {sha: (n++ && drift ? "b" : "a").repeat(40)} });
      const checks = [1,2].map(id => ({ id, status: "completed", conclusion: "failure" }));
      return Response.json(String(url).includes("check-runs") ? { total_count: count, check_runs: reverse ? checks.reverse() : checks } : { total_count: 0, statuses: [] });
    };
    return readChecks(fetcher,"token",watch,"user");
  };
  expect(await read(2,true)).toEqual(await read(2,false));
  await expect(read(3,false)).rejects.toThrow(/incomplete/i);
  await expect(read(2,true,true)).rejects.toThrow(/changed/);
});
it("rejects mapped, scheduled, writable or retryable specialist definitions", () => {
  const definition = pipelineDefinitionSchema.parse({ version:1, id:"11111111-1111-4111-8111-111111111111", revision:1, name:"Inspect", cwd:"/scratch", steps:[{id:"inspect",title:"Inspect",task:"Read",kind:"agent",botIds:[id]}], budget:{maxConcurrent:1,maxAttempts:1,reservedTokens:1000,reservedCostCents:100} });
  expect(specialist(definition)).toEqual(id);
  for (const patch of [{ schedule: row.schedule }, {maxCycles:2}, {budget:{...definition.budget,maxAttempts:2}}, ...[{worktree:true},{mapInput:"topics"},{botIds:[id,id]}].map(change=>({steps:[{...definition.steps[0],...change}]}))]) expect(()=>specialist({...definition,...patch})).toThrow();
});
it("keeps event ownership across restarts and competing destinations",async()=>{
  const routes = new Routes(bots);
  await routes.initialize();
  expect(await routes.claim("event",id,row.id,"ordinary",slot(1))).toBe(true);
  expect(await new Routes(bots).claim("event",id,row.id,"specialist",slot(2))).toBe(false);
});

it("links one authorized specialist to a private result after restart", async () => {
  const { PipelineStore } = await import("./pipeline-store");
  const { reserveAttempt, completeAttempt } = await import("./pipeline-engine");
  const { Priorities } = await import("./proactivity");
  const { fingerprint } = await import("./observation-routing");
  const pipelines = new PipelineStore(bots);
  const snapshot = { botId: id, name: "Report", provider: "claude", model: "test", modeId: null, thinkingOptionId: null, providerOptions: {}, instructions: "Review" };
  const definition = await pipelines.saveDefinition(pipelineDefinitionSchema.parse({ version:1, id:"11111111-1111-4111-8111-111111111111", revision:0, name:"Inspect", cwd:"/scratch", steps:[{id:"inspect",title:"Inspect",task:"Read",kind:"agent",botIds:[id]}], budget:{maxConcurrent:1,maxAttempts:1,reservedTokens:1000,reservedCostCents:100} }));
  await store.update(id,row.id,{watch:{...watch,workflow:{id:definition.id,revision:definition.revision,snapshot:fingerprint([snapshot])}}});
  const observe = async (i:number) => store.admit(id,row.id,slot(i),attempt(i),[],dispatchFingerprint((await store.list(id))[0]),{key:`check${i}`,failed:true,generation:"user"});
  await observe(1);
  expect((await observe(2)).run?.specialist).toBe(true);
  await expect(pipelines.start(definition.id,{},"watch:check2",[{...snapshot,model:"other"}])).rejects.toThrow(/changed/);
  const { run } = await pipelines.start(definition.id,{},"watch:check2",[snapshot]);
  const attemptId = "22222222-2222-4222-8222-222222222222";
  await pipelines.mutateRun(run.id,null,current=>reserveAttempt(current,"inspect",attemptId));
  await pipelines.mutateRun(run.id,null,current=>completeAttempt(current,attemptId,"turn","succeeded","Private review"));
  await store.reconcileSpecialist(pipelines);
  const priorities = new Priorities(new BotStore(bots.root));
  await priorities.apply({action:"settings",botId:id,enabled:true,capture:false,slack:false});
  expect((await priorities.rows()).map(entry=>entry.draft)).toEqual(["Private review"]);
  expect(await priorities.rows(true)).toEqual([]);
  await store.update(id,row.id,{watch:{...watch,number:99}});
  expect((await priorities.rows())[0].title).toBe("acme/site#1");
  await store.remove(id,row.id);
  expect((await priorities.rows())[0].draft).toBe("Private review");
  const { registerPipelineRpcs } = await import("./pipeline-rpc");
  const { pipelineActionRpc, pipelineListRpc } = await import("../shared/pipeline-rpc");
  const handlers = new Map<string,Function>();
  registerPipelineRpcs({ handle:(contract:{name:string},handler:Function)=>handlers.set(contract.name,handler) } as never,{connect:()=>{}} as never, async()=>({initialize:async()=>{},store:pipelines}) as never);
  const guest = {paseo:{},account:{id:"guest",service:false},origin:{sessionId:"guest",transport:"direct"}};
  expect((await handlers.get(pipelineListRpc.name)!({},guest)).runs).toEqual([]);
  await expect(handlers.get(pipelineActionRpc.name)!({action:"cancel",runId:run.id},guest)).rejects.toThrow(/verified owner/);
  await bots.patch(id,{connectors:{}});
  expect(await priorities.rows()).toEqual([]);
});

it("pauses on refused access and requires a fresh probe of that exact record",async()=>{
  const failed = await store.admit(id,row.id,slot(1),attempt(1),[],dispatchFingerprint(row),{ error:"access" });
  expect(failed.alert).toBe(true);
  const paused = (await store.list(id))[0];
  await expect(store.resumeChecked(id,row.id,JSON.stringify(paused),{ error:"transient" })).rejects.toThrow(/probe/);
  const probe = {generation:"new",key:"probe",failed:false};
  await store.resumeChecked(id,row.id,JSON.stringify(paused),probe);
  await expect(store.resumeChecked(id,row.id,JSON.stringify(paused),probe)).rejects.toThrow(/changed/);
  expect((await store.list(id))[0].active).toBe(true);
});

it("charges reservations across restart, carries pending work across midnight and refuses a backwards clock",async()=>{
  const routes = new Routes(bots);
  const claim = (key:string,now:number) => bots.serialize(()=>new Routes(bots).claim(key,id,row.id,"review",slot(1),"generation","snapshot",now));
  const now=Date.parse(slot(1));
  expect(await claim("a",now)).toBe(true);
  await expect(claim("b",now+86400000)).rejects.toThrow(/busy/);
  await routes.release("a");
  expect(await claim("b",now+1000)).toBe(true);
  await routes.release("b");
  await expect(claim("c",now+2000)).rejects.toThrow(/limit/);
  await expect(claim("c",now)).rejects.toThrow(/clock/);
  expect(await claim("c",now+86400000)).toBe(true);
});

it("recovers an interrupted unlinked reservation only at startup", async () => {
  const { PipelineStore } = await import("./pipeline-store");
  const routes = new Routes(bots);
  const pipelines = new PipelineStore(bots);
  await routes.claim("orphan",id,row.id,"review",slot(1));
  await store.reconcileSpecialist(pipelines);
  expect(await routes.pending()).toBe("orphan");
  await new AutomationStore(bots).reconcileSpecialist(pipelines,true);
  expect(await routes.pending()).toBeNull();
  expect(await routes.claim("orphan",id,row.id,"ordinary",slot(2))).toBe(false);
});

it("does not release an acknowledged specialist whose termination is unconfirmed", async () => {
  const routes = new Routes(bots);
  await routes.claim("unknown",id,row.id,"review",slot(1));
  await routes.linked("unknown");
  const pipelines = { listRuns:async()=>[{requestKey:"watch:unknown",state:"failed",attempts:[{state:"failed",terminationUnconfirmed:true}]}] };
  await store.reconcileSpecialist(pipelines as never);
  await expect(routes.claim("second",id,row.id,"review",slot(2))).rejects.toThrow(/busy/);
});
