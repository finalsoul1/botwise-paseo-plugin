import { createHash } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { watchSchema, type Watch } from "../shared/items";
import type { PipelineDefinition } from "../shared/pipelines";
import { githubRequest } from "./connectors/github";
import { readJson, type BotStore } from "./store";

export type Observation = { key: string; generation: string; failed: boolean; head?: string } | { error: "access" | "transient" };
export const fingerprint = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const count = z.number().int().nonnegative().safe();
const state = z.string().regex(/^[a-z_]{1,32}$/);
const check = z.object({ id: count, status: state, conclusion: state.nullable() });
const status = z.object({ id: count, state });
const pull = z.object({ head: z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) }) });
export async function readChecks(fetcher: typeof fetch, token: string, raw: Watch, account: string) {
  const { repo, number } = watchSchema.parse(raw);
  const signal = AbortSignal.timeout(10000);
  async function read<T>(path: string, schema: z.ZodType<T>) {
    const result = await githubRequest((url, init) => fetcher(url, { ...init, signal, redirect: "error" }), token, `/repos/${repo}/${path}`);
    if (result.next) throw new Error("Incomplete check results.");
    return schema.parse(result.data);
  }
  const head = (await read(`pulls/${number}`, pull)).head.sha;
  const [a,b] = await Promise.all([
    read(`commits/${head}/check-runs?per_page=100`, z.object({ total_count: count, check_runs: z.array(check).max(100) })),
    read(`commits/${head}/status?per_page=100`, z.object({ total_count: count, statuses: z.array(status).max(100) })),
  ]);
  if (a.total_count !== a.check_runs.length || b.total_count !== b.statuses.length) throw new Error("Incomplete check results.");
  if ((await read(`pulls/${number}`, pull)).head.sha !== head) throw new Error("Pull request changed while checking.");
  const failed = a.check_runs.some(row => row.status === "completed" && ["failure","timed_out","action_required","startup_failure"].includes(row.conclusion ?? "")) || b.statuses.some(row => ["failure","error"].includes(row.state));
  const checks = a.check_runs.sort((x,y)=>x.id-y.id);
  const statuses = b.statuses.sort((x,y)=>x.id-y.id);
  const key = fingerprint([account, repo, number, head, checks, statuses]);
  return { key, failed, head };
}

export function specialist(definition: PipelineDefinition) {
  const [step] = definition.steps;
  if (definition.active || definition.schedule || definition.steps.length !== 1 || definition.maxCycles !== 1 || definition.budget.maxConcurrent !== 1 || definition.budget.maxAttempts !== 1 || step.kind !== "agent" || step.worktree || step.mapInput || step.botIds.length !== 1 || step.needs.length || step.reserveTokens > definition.budget.reservedTokens || step.reserveCostCents > definition.budget.reservedCostCents || definition.requiredInputs.some(key => key !== "finding")) throw new Error("Choose an unscheduled workflow with one unmapped read-only Claude step, one bot, one cycle and one attempt.");
  return step.botIds[0];
}

const route = z.object({ botId: z.string(), automationId: z.string(), destination: z.string(), slot: z.string(), generation: z.string(), snapshot: z.string(), repo: z.string(), number: count, linked: z.boolean() });
const ledger = z.object({ version: z.literal(1), events: z.record(z.string(), route), day: z.string(), last: z.number(), used: z.number().int().nonnegative(), pending: z.string().nullable() });
// The routing choice and specialist budget share one atomic write. Call only inside BotStore.serialize.
export class Routes {
  constructor(private readonly bots: BotStore) {}
  private get path() { return join(this.bots.root, "observation-routes.json"); }
  private read() { return readJson(this.path, ledger.nullable(), null); }
  private write(data: z.infer<typeof ledger>) { return this.bots.writeAtomic(this.path, JSON.stringify(ledger.parse(data)), 0o600); }
  async initialize() {
    if (await this.read()) return;
    for (const bot of await this.bots.list()) {
      const rows = await readJson(join(this.bots.dir(bot.id), "automations.json"), z.array(z.object({ watch: z.unknown().optional() })), []);
      if (rows.some(row => row.watch)) throw new Error("Missing route history. Restore it before enabling checks.");
    }
    await this.write({ version: 1, events: {}, day: "", last: 0, used: 0, pending: null });
  }
  async claim(key: string, botId: string, automationId: string, destination: string, slot: string, generation = "", snapshot = "", now = Date.now(), source?: Watch) {
    const data = await this.read();
    if (!data || now < data.last) throw new Error("Route history missing or clock moved backwards.");
    if (Object.hasOwn(data.events,key)) return false;
    if (Object.keys(data.events).length >= 10000) throw new Error("Inspect route history: 10,000 events retained.");
    const day = new Date(now).toISOString().slice(0,10);
    if (day !== data.day) { data.used = 0; data.day = day; }
    if (destination !== "ordinary") {
      if (data.pending || data.used >= 2) throw new Error("Specialist busy or daily limit reached.");
      data.pending = key;
      data.used++;
    }
    data.last = now;
    data.events[key] = { botId, automationId, destination, slot, generation, snapshot, repo: source?.repo ?? "", number: source?.number ?? 0, linked: false };
    await this.write(data);
    return true;
  }
  async records() { return (await this.read())?.events ?? {}; }
  async pending() { return (await this.read())?.pending; }
  async owner(key: string) {
    const data = await this.read();
    if (!data || data.pending !== key || !data.events[key]) throw new Error("Specialist reservation is not current.");
    return data.events[key];
  }
  async linked(key: string) {
    const data = await this.read();
    if (!data?.events[key]) throw new Error("Missing route reservation.");
    data.events[key].linked = true;
    await this.write(data);
  }
  async release(key: string) {
    const data = await this.read();
    if (data?.pending !== key) return;
    data.pending = null;
    await this.write(data);
  }
}
