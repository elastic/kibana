/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The visits of the journey that are on the screen, by index: the first and the last. */
export interface VisibleRange {
  first: number;
  last: number;
}

/** Where a drawn card is on the screen. */
export interface CardPosition {
  index: number;
  top: number;
  bottom: number;
}

/**
 * The visits on the screen: those with any of their card between `viewTop`, under what sticks to
 * the top of the page, and `viewBottom`. Null when none is, as when the journey is off the screen or
 * what sticks to the page leaves no room to see it.
 */
export const visibleRangeOf = (
  cards: CardPosition[],
  viewTop: number,
  viewBottom: number
): VisibleRange | null => {
  if (viewTop >= viewBottom) {
    return null;
  }
  const onScreen = cards.filter(
    ({ top, bottom }) => bottom - top > 0 && bottom > viewTop && top < viewBottom
  );
  if (onScreen.length === 0) {
    return null;
  }
  const indices = onScreen.map(({ index }) => index);
  return { first: Math.min(...indices), last: Math.max(...indices) };
};

export interface VisibleRangeStore {
  get: () => VisibleRange | null;
  set: (range: VisibleRange | null) => void;
  subscribe: (listener: () => void) => () => void;
}

/**
 * Where the page is scrolled to in the journey, outside React state: it changes with every scroll,
 * and only what draws it, the timeline, should draw again, not the hundreds of cards it describes.
 */
export const createVisibleRangeStore = (): VisibleRangeStore => {
  let current: VisibleRange | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (range) => {
      const same =
        range === current ||
        (range !== null &&
          current !== null &&
          range.first === current.first &&
          range.last === current.last);
      if (same) {
        return;
      }
      current = range;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};
