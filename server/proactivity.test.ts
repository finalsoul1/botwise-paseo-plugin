import { afterEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BotStore } from "./store";
import { ownerContext, commitment, Priorities } from "./proactivity";
import { ItemStore } from "./items";

const actor = { account: { id: "owner", service: false }, origin: { transport: "direct", sessionId: "local" } };
const root = await mkdtemp(join(tmpdir(), "bw-priorities-"));
const bots = new BotStore(root);
const input = { name: "Reporter", purpose: "Test", provider: "claude", model: "test", modeId: null, enabled: true, memoryEnabled: true };
afterEach(async () => rm(root, { recursive: true, force: true }));
it("accepts only independently attributed, explicit owner promises", () => {
  expect(ownerContext(actor)).toBe(true);
  for (const context of [{ paseo: {} }, { ...actor, account: { id: "owner", service: true } }, { ...actor, account: { id: "guest", service: false } }, { ...actor, origin: { ...actor.origin, agentId: "bot" } }]) expect(ownerContext(context)).toBe(false);
  const message = { type: "user_message", text: "I'll send migration notes by 2031-01-01T12:00Z", author: { accountId: "owner" }, clientMessageId: "original" };
  expect(commitment(message, "original")).toMatchObject({ title: "send migration notes" });
  for (const patch of [{ author: undefined }, { clientMessageId: "other" }, { text: 'He said "I will reply by Friday"' }, { text: "I might send it" }, { text: "I will not send it by Friday" }]) expect(commitment({ ...message, ...patch }, "original")).toBeNull();
});
it("persists owner entries, isolates equal item numbers, snoozes, corrects and removes drafts", async () => {
  const a = await bots.save(input), b = await bots.save({ ...input, name: "Other" });
  const service = new Priorities(bots);
  for (const bot of [a,b]) {
    await service.apply({ action: "settings", botId: bot.id, enabled: true, capture: false, slack: false });
    await new ItemStore(bots).add(bot.id, { title: "Same title", chatId: null });
  }
  const due = new Date(Date.now()+3600000).toISOString();
  await service.apply({ action: "save", botId: a.id, title: "Review", due });
  const rows = await new Priorities(new BotStore(root)).rows();
  expect(new Set(rows.map(r => r.key)).size).toBe(3);
  const first = rows[0];
  expect(first.draft).toContain("Review");
  const edit = { action: "save" as const, botId: a.id, key: first.key, revision: first.revision, title: "Review again", due };
  await service.apply(edit);
  await expect(service.apply(edit)).rejects.toThrow(/changed/);
  await service.apply({ action: "snooze", key: first.key, until: due });
  expect(await service.rows()).toHaveLength(2);
  await service.apply({ action: "delete", botId: a.id, key: first.key, revision: 2 });
  expect(await service.rows(false, Date.now()+7200000)).toHaveLength(2);
});

it("matches a completed owner turn once and ignores queued, replayed, spoofed and restarted sends", async () => {
  const { OwnerMessages } = await import("./proactivity");
  const gate = new OwnerMessages();
  const store = new BotStore(await mkdtemp(join(tmpdir(), "bw-origin-")));
  try {
    const bot = await store.save(input), service = new Priorities(store);
    await service.apply({ action: "settings", botId: bot.id, enabled: true, capture: true, slack: false });
    const text = "I will send the report by 2031-01-01T12:00Z";
    const send = { source: "user", agent: { id: "a" }, messageId: "m", text };
    const item = { type: "user_message", text, author: { accountId: "owner" }, clientMessageId: "m" };
    for (const source of ["agent", "queue"]) {
      gate.observe({ ...send, source }, actor);
      await gate.complete(service, bot.id, "a", "t", item);
    }
    gate.observe(send, actor);
    await new OwnerMessages().complete(service, bot.id, "a", "t", item);
    await gate.complete(service, bot.id, "a", "t", { ...item, text: text.replace("report", "notice") });
    expect(await service.rows()).toEqual([]);
    gate.observe(send, actor);
    await gate.complete(service, bot.id, "a", "t", item);
    await gate.complete(service, bot.id, "a", "t", item);
    expect(await service.rows()).toHaveLength(1);
    await store.patch(bot.id, { memoryEnabled: false });
    expect(await service.rows()).toEqual([]);
  } finally { await rm(store.root, { recursive: true, force: true }); }
});
