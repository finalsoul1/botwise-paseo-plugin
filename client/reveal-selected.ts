import { useEffect, useRef } from "react";
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, ScrollView } from "react-native";

type Span = { x: number; width: number };
const PEEK = 32;

// Where a horizontal row must scroll to so the item is fully visible with part of its neighbour, or null when it already is.
export function revealOffset(item: Span, view: { offset: number; width: number; content: number }): number | null {
  const last = Math.max(0, view.content - view.width);
  const start = Math.max(0, item.x - PEEK);
  const end = Math.min(last, item.x + item.width + PEEK - view.width);
  if (start < view.offset) return Math.min(start, last);
  return end > view.offset ? Math.min(end, item.x) : null;
}

export function useRevealSelected<Id extends string>(value: Id) {
  const scroller = useRef<ScrollView>(null);
  const items = useRef(new Map<Id, Span>());
  const view = useRef({ offset: 0, width: 0, content: 0 });
  const changed = useRef(false);
  const reveal = (id = value, animated = changed.current) => {
    const item = items.current.get(id);
    if (!item || !view.current.width || !view.current.content) return;
    const x = revealOffset(item, view.current);
    if (x !== null) scroller.current?.scrollTo({ x, animated });
  };
  const seen = useRef(value);
  useEffect(() => {
    if (seen.current === value) return;
    seen.current = value;
    changed.current = true;
    reveal();
  }, [value]);
  return {
    row: {
      ref: scroller,
      scrollEventThrottle: 16,
      onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => { view.current.offset = event.nativeEvent.contentOffset.x; },
      onLayout: (event: LayoutChangeEvent) => { view.current.width = event.nativeEvent.layout.width; reveal(); },
      onContentSizeChange: (width: number) => { view.current.content = width; reveal(); },
    },
    item: (id: Id) => ({
      onLayout: (event: LayoutChangeEvent) => {
        const { x, width } = event.nativeEvent.layout;
        items.current.set(id, { x, width });
        if (id === value) reveal();
      },
      onKeyboardFocus: () => reveal(id, true),
    }),
  };
}
