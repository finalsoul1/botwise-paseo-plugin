import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { botIdSchema } from "./bots";

export const sourceSettings = z.object({pulls:z.boolean(),tickets:z.boolean(),conversations:z.boolean(),updates:z.boolean()});
export const options = z.object({semantic:z.boolean().optional(),specialists:z.boolean().optional(),sources:sourceSettings.optional()});
export const preferences = z.object({ enabled: z.boolean(), capture: z.boolean(), drafts: z.boolean().optional(), slack: z.boolean() });
const key = z.string().min(1).max(500);
const revision = z.number().int().positive();
const title = z.string().trim().min(1).max(120);
const instant = z.string().datetime();
export const priorityAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }),
  options.extend(preferences.shape).extend({ action: z.literal("settings"), expectedRevision:z.number().int().nonnegative().optional(), botId: botIdSchema }),
  z.object({ action: z.literal("save"), botId: botIdSchema, title, due: instant, key: key.optional(), revision: revision.optional() }),
  z.object({ action: z.literal("delete"), botId: botIdSchema, key, revision }),
  z.object({action:z.literal("resetFeedback"),botId:botIdSchema}),
  z.object({ action: z.literal("snooze"), key, until: instant }),
]);
export type PriorityAction = z.infer<typeof priorityAction>;
export const priorityRow = z.object({ candidate:z.boolean().optional(), refs:z.array(z.string()).optional(), specialist:z.object({id:botIdSchema,name:z.string(),matches:z.array(z.string())}).optional(), key, botId: botIdSchema, name: z.string(), title: z.string(), reason: z.string(), due: instant.optional(), revision: revision.optional(), draft: z.string().optional(), draftState: z.string().optional(), quote: z.string().optional(), source: z.string().optional() });
export type Priority = z.infer<typeof priorityRow>;
export const prioritiesRpc = defineRpc({ name: "botwise.priorities", input: priorityAction, output: z.object({ available: z.boolean(), rows: z.array(priorityRow), bots: z.array(options.extend(preferences.shape).extend({ settingsRevision:z.number().optional(),feedbackCount:z.number().optional(), pending:z.number().optional(), failed:z.number().optional(), claude:z.boolean().optional(), id: botIdSchema, name: z.string(), memory: z.boolean() })) }) });
