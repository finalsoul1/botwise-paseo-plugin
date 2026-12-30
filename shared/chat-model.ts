import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { botIdSchema } from "./bots";
const name = z.string().min(1).max(200);
const target = z.object({botId:botIdSchema,agentId:name});
export const modelChange = target.extend({ action:z.enum(["switch","arm","clear"]), expected:name.nullable(), provider:name, model:name });
export const chatModelRpc = defineRpc({
  name:"botwise.chat.model", input:z.union([target.extend({action:z.literal("list")}),modelChange]),
  output:z.object({model:name.nullable(),provider:name,options:z.array(z.object({id:name,label:z.string()})),backup:name.nullable(),notice:z.string().nullable()}),
});
