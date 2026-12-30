import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";
import { serverText, setLocaleSource, t } from "./i18n";
import { KO } from "./i18n/ko";
import { KO_BOT } from "./i18n/ko-bot";
import { KO_BOTS } from "./i18n/ko-bots";
import { KO_OPERATIONS } from "./i18n/ko-operations";
import { KO_SERVER } from "./i18n/ko-server";
import { KO_SETTINGS } from "./i18n/ko-settings";
import { KO_TEMPLATES } from "./i18n/ko-templates";

const names = (text: string) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort();

// Every string literal inside the first argument of t(...), both sides of a conditional included.
function usedKeys(): string[] {
  const keys: string[] = [];
  for (const file of readdirSync(__dirname).filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."))) {
    const tree = ts.createSourceFile(file, readFileSync(join(__dirname, file), "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const collect = (node: ts.Expression): void => {
      if (ts.isStringLiteralLike(node)) keys.push(node.text);
      else if (ts.isParenthesizedExpression(node)) collect(node.expression);
      else if (ts.isConditionalExpression(node)) {
        collect(node.whenTrue);
        collect(node.whenFalse);
      } else if (ts.isTemplateExpression(node)) throw new Error(`${file}: t() needs a plain string with {placeholders}: ${node.getText()}`);
    };
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "t" && node.arguments[0]) collect(node.arguments[0]);
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  return [...new Set(keys)];
}

describe("Korean text", () => {
  afterEach(() => setLocaleSource(null));

  it("has a translation for every literal passed to t()", () => {
    expect(usedKeys().filter((key) => !Object.hasOwn(KO, key))).toEqual([]);
  });

  it("keeps the placeholders of the English text", () => {
    expect(Object.entries({ ...KO, ...KO_SERVER }).filter(([en, ko]) => names(en).join() !== names(ko).join())).toEqual([]);
  });

  it("translates the same English text the same way everywhere", () => {
    const seen = new Map<string, string>();
    const conflicts: string[] = [];
    for (const [en, ko] of [KO_BOT, KO_SETTINGS, KO_OPERATIONS, KO_BOTS, KO_TEMPLATES].flatMap((part) => Object.entries(part))) {
      if (seen.has(en) && seen.get(en) !== ko) conflicts.push(`${en}: ${seen.get(en)} / ${ko}`);
      seen.set(en, ko);
    }
    expect(conflicts).toEqual([]);
  });

  it("translates a server message held inside another one", () => {
    setLocaleSource({ locale: "ko-KR" });
    expect(serverText("Result not delivered: This bot is paused.")).toBe("결과를 전달하지 못했습니다: 봇이 일시 중지되어 있습니다.");
    expect(serverText("Result not delivered: socket closed")).toBe("결과를 전달하지 못했습니다: socket closed");
  });

  it("stays English unless Paseo is in Korean", () => {
    setLocaleSource({ locale: "de" });
    expect(t("{count} left", { count: 2 })).toBe("2 left");
    expect(serverText("anything")).toBe("anything");
  });
});
