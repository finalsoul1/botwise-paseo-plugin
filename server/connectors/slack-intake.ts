import { z } from "zod";
import type { Credentials } from "./vault";

type Slack = NonNullable<Credentials["slack"]>;
const raw = z.record(z.string(), z.unknown());
const direct = z.object({ type:z.literal("message"), user:z.string().regex(/^[UW][A-Z0-9]+$/), ts:z.string().regex(/^\d{1,12}\.\d{1,6}$/), text:z.string().default(""), bot_id:z.never().optional(), subtype:z.literal("file_share").optional(), thread_ts:z.string().regex(/^\d{1,12}\.\d{1,6}$/).optional() }).passthrough();
export const codeMessage = /^BW-[A-F0-9]{8}$/i;
export function pairingCandidate(payload: Record<string,unknown>, team: string, code: string, start: number) {
  const event = direct.safeParse(payload.event);
  if (payload.team_id !== team || !event.success) return null;
  const e = event.data;
  return !e.subtype && !e.thread_ts && e.channel_type === "im" && /^D[A-Z0-9]+$/.test(String(e.channel)) && Number(e.ts)*1000 >= start && e.text.trim().toUpperCase() === code ? e.user : null;
}

async function get(fetcher: typeof fetch, token: string, method: string, params: Record<string,string>) {
  const url = new URL(`https://slack.com/api/${method}`);
  for (const [key,value] of Object.entries(params)) url.searchParams.set(key,value);
  const response = await fetcher(url.href,{ headers:{Authorization:`Bearer ${token}`},redirect:"error",signal:AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Slack ${method} returned ${response.status}.`);
  const data = raw.parse(await response.json());
  if (data.ok !== true) throw new Error(`Slack ${method} failed. Check the app permissions.`);
  return data;
}

export async function recoverMessages(fetcher: typeof fetch, slack: Slack, channel: string, since: number, now: number, root?: string) {
  const oldest = Math.max(since, now - 86400000);
  const rows: z.infer<typeof direct>[] = [];
  let cursor = "";
  for (let page=0;page<10;page++) {
    const data = await get(fetcher,slack.botToken,root ? "conversations.replies" : "conversations.history",{channel, oldest:String(oldest/1000), latest:String(now/1000), inclusive:"true", limit:"100", ...(root ? {ts:root} : {}), ...(cursor ? {cursor} : {})});
    for (const item of z.array(raw).parse(data.messages)) {
      const parsed = direct.safeParse(item);
      if (!parsed.success) continue;
      const e = parsed.data;
      if (e.user !== slack.ownerId || e.edited || e.hidden || e.ts === root || (root && e.thread_ts !== root) || Number(e.ts)*1000 < oldest || Number(e.ts)*1000 > now || e.text.trim().startsWith("!") || codeMessage.test(e.text.trim())) continue;
      rows.push({...e,channel,channel_type:"im"});
    }
    cursor = z.object({next_cursor:z.string().optional()}).optional().parse(data.response_metadata)?.next_cursor ?? "";
    if (!cursor && !data.has_more) return rows.sort((a,b)=>Number(a.ts)-Number(b.ts));
    if (!cursor) break;
  }
  throw new Error("Slack history incomplete. The recovery cursor was not advanced.");
}

function rich(value: unknown, depth = 0): string {
  if (depth > 5 || !Array.isArray(value)) return "";
  return value.slice(0,50).map(item => {
    if (!item || typeof item !== "object") return "";
    if (typeof item.text === "string") return item.text.slice(0,2000);
    if (typeof item.text?.text === "string") return item.text.text.slice(0,2000);
    return rich(item.elements,depth+1);
  }).join(" ").slice(0,3000);
}
function transcript(file: Record<string,unknown>) {
  const data = raw.safeParse(file.transcription).data;
  const lines = Array.isArray(data?.lines) ? data.lines.slice(0,200).map(row => typeof row?.text === "string" ? row.text : "").join(" ").trim() : "";
  const text = [file.vtt,data?.vtt,data?.text,file.transcription,lines].find(value => typeof value === "string" && value.length > 0);
  if (typeof text !== "string" || /^https?:/i.test(text)) return "";
  return text.slice(0,20000).split(/\r?\n/).filter(line=>!/^WEBVTT|-->|^\d+$/.test(line)).join(" ").replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim().slice(0,3500);
}
export async function slackContext(event: Record<string,unknown>, token: string, fetcher: typeof fetch) {
  const parts: string[] = [];
  for (const item of Array.isArray(event.attachments) ? event.attachments.slice(0,4) : []) {
    if (!item || !(item.is_msg_unfurl || item.is_share || item.message_blocks)) continue;
    const text = typeof item.text === "string" && item.text.trim() ? item.text : rich(item.message_blocks) || (typeof item.fallback === "string" ? item.fallback : "");
    parts.push(`Forwarded message: ${text.slice(0,3000) || "[no readable text]"}`);
  }
  for (const file of Array.isArray(event.files) ? event.files.slice(0,3) : []) {
    if (!file || (!String(file.mimetype).startsWith("audio/") && file.subtype !== "slack_audio" && file.media_display_type !== "audio")) continue;
    let words = transcript(file);
    if (!words && /^F[A-Z0-9]+$/.test(file.id)) {
      const info = await get(fetcher,token,"files.info",{file:file.id});
      words = transcript(raw.parse(info.file));
    }
    parts.push(words ? `Voice transcript: ${words}` : "Voice transcript unavailable. Ask the sender to resend as text.");
  }
  return parts.join("\n").slice(0,5000);
}
