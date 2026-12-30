import { expect, it } from "vitest";
import { revealOffset } from "./reveal-selected";

const view = { offset: 0, width: 300, content: 600 };

it("leaves the row alone when the item and part of its neighbour are visible", () => {
  expect(revealOffset({ x: 100, width: 80 }, view)).toBeNull();
  expect(revealOffset({ x: 0, width: 80 }, view)).toBeNull();
  expect(revealOffset({ x: 520, width: 80 }, { ...view, offset: 300 })).toBeNull();
});

it("scrolls just far enough to show a cut-off item with part of the next one", () => {
  expect(revealOffset({ x: 250, width: 100 }, view)).toBe(82);
  expect(revealOffset({ x: 100, width: 80 }, { ...view, offset: 200 })).toBe(68);
});

it("stops at the end of the row and shows the start of an item wider than it", () => {
  expect(revealOffset({ x: 520, width: 80 }, view)).toBe(300);
  expect(revealOffset({ x: 100, width: 400 }, view)).toBe(100);
});

it("does not scroll a row that fits", () => {
  expect(revealOffset({ x: 200, width: 80 }, { offset: 0, width: 300, content: 280 })).toBeNull();
});
