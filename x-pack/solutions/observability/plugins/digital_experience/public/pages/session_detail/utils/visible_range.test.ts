/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createVisibleRangeStore, visibleRangeOf } from './visible_range';

const card = (index: number, top: number, bottom: number) => ({ index, top, bottom });

describe('visibleRangeOf', () => {
  const cards = [
    card(4, -300, -10),
    card(5, -10, 90),
    card(6, 90, 190),
    card(7, 190, 600),
    card(8, 616, 700),
  ];

  it('is the first and the last visit with any of their card on the screen', () => {
    // The screen is 100 to 500: visit 5 ends at 90, above it, so 6 is the first.
    expect(visibleRangeOf(cards, 100, 500)).toEqual({ first: 6, last: 7 });
  });

  it('counts a card that is only partly on the screen, at either end', () => {
    expect(visibleRangeOf(cards, 50, 650)).toEqual({ first: 5, last: 8 });
  });

  it('takes what sticks to the top as where the screen starts', () => {
    expect(visibleRangeOf(cards, 0, 100)).toEqual({ first: 5, last: 6 });
  });

  it('is null when no card is on the screen, or none has a size to be seen', () => {
    expect(visibleRangeOf(cards, 800, 1000)).toBeNull();
    expect(visibleRangeOf([card(1, 0, 0)], 0, 500)).toBeNull();
    expect(visibleRangeOf([], 0, 500)).toBeNull();
  });

  it('is null when what sticks to the page leaves no room to see a card', () => {
    // A short or zoomed window, where the controls reach the bottom of it.
    expect(visibleRangeOf(cards, 500, 500)).toBeNull();
    expect(visibleRangeOf(cards, 700, 400)).toBeNull();
  });
});

describe('createVisibleRangeStore', () => {
  it('holds the range, and tells those that follow it when it changes', () => {
    const store = createVisibleRangeStore();
    const listener = jest.fn();
    const unsubscribe = store.subscribe(listener);

    expect(store.get()).toBeNull();
    store.set({ first: 2, last: 5 });
    expect(store.get()).toEqual({ first: 2, last: 5 });
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    store.set({ first: 3, last: 6 });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('says nothing when the range stays the same, as a scroll within a visit does', () => {
    const store = createVisibleRangeStore();
    store.set({ first: 2, last: 5 });
    const listener = jest.fn();
    store.subscribe(listener);

    store.set({ first: 2, last: 5 });
    store.set(null);
    store.set(null);

    expect(listener).toHaveBeenCalledTimes(1);
  });
});
