import { KO } from "./i18n/ko";
import { KO_SERVER } from "./i18n/ko-server";

// The English text is the key, so upstream merges stay small and untranslated text falls back to English.
export type Values = Record<string, string | number>;
type LocaleSource = { readonly locale: string };

let source: LocaleSource | null = null;

export function setLocaleSource(next: LocaleSource | null | undefined): void {
  source = next ?? null;
}

export const locale = (): string => source?.locale ?? "en";
// undefined keeps the device's own date and number format.
export const dateLocale = (): string | undefined => (locale() === "en" ? undefined : locale());
const korean = (): boolean => locale().split("-")[0] === "ko";

const fill = (text: string, values?: Values): string =>
  values ? text.replace(/\{(\w+)\}/g, (match, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : match)) : text;

export function t(text: string, values?: Values): string {
  return fill(korean() && Object.hasOwn(KO, text) ? KO[text]! : text, values);
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
let patterns: Array<{ match: RegExp; names: string[]; text: string }> | null = null;

// Longest fixed beginning first, so "{name} is paused." does not take a message that only ends that way.
function serverPatterns() {
  patterns ??= Object.entries(KO_SERVER)
    .filter(([key]) => /\{\w+\}/.test(key))
    .map(([key, text]) => {
      const names: string[] = [];
      const body = key.split(/(\{\w+\})/).map((part) => {
        const name = /^\{(\w+)\}$/.exec(part)?.[1];
        if (!name) return escaped(part);
        names.push(name);
        return "([\\s\\S]+?)";
      }).join("");
      return { match: new RegExp(`^${body}$`), names, text, prefix: key.indexOf("{") };
    })
    .sort((a, b) => b.prefix - a.prefix);
  return patterns;
}

// Placeholders that usually hold another server message.
const NESTED = new Set(["error", "detail", "note"]);

// Server messages arrive in English with their values already filled in, so those are matched by pattern.
export function serverText(message: string): string {
  if (!korean()) return message;
  if (Object.hasOwn(KO_SERVER, message)) return KO_SERVER[message]!;
  for (const { match, names, text } of serverPatterns()) {
    const found = match.exec(message);
    if (found) return fill(text, Object.fromEntries(names.map((name, index) => [name, NESTED.has(name) ? serverText(found[index + 1]!) : found[index + 1]!])));
  }
  return message;
}
