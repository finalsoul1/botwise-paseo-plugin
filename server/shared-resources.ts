import { join } from "node:path";
import { z } from "zod";
import { botIdSchema } from "../shared/bots";
import { resourceTitle } from "../shared/library";
import { skillIdSchema } from "../shared/workflows";
import { mcpConfigSchema } from "./mcp-config";
import { type BotStore, readJson } from "./store";

const base = z.object({ id: z.uuid(), label: resourceTitle, grants: z.array(botIdSchema).max(200), revision: z.number().int().nonnegative() });
export const resources = z.array(z.discriminatedUnion("kind", [
  base.extend({ kind: z.literal("skill"), name: skillIdSchema, text: z.string().min(1).max(32000) }),
  base.extend({ kind: z.literal("mcp"), name: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/i).refine(name => !["paseo","botwise"].includes(name.toLowerCase())), config: mcpConfigSchema }),
])).max(100);
export type Resource = z.infer<typeof resources>[number];
export const libraryPath = (bots: BotStore) => join(bots.root, "shared-resources.json");
export async function sharedResources(bots: BotStore) {
  try { return await readJson(libraryPath(bots), resources, []); }
  catch { throw new Error("Cannot read the shared library. Check its permissions and format on the host."); }
}
