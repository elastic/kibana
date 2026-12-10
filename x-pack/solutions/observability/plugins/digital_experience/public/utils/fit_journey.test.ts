/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fitJourney } from './fit_journey';

const fit = (overrides: Partial<Parameters<typeof fitJourney>[0]> = {}) =>
  fitJourney({
    stepWidths: [50, 50, 50, 50, 50],
    separatorWidth: 10,
    badgeWidth: 30,
    available: 1000,
    markedSteps: new Set(),
    ...overrides,
  });

describe('fitJourney', () => {
  it('draws every step when they fit the row', () => {
    // 5 steps and 4 separators: 290.
    expect(fit({ available: 290 })).toEqual([true, true, true, true, true]);
  });

  it('draws every step until the width is known', () => {
    expect(fit({ available: 0 })).toEqual([true, true, true, true, true]);
  });

  it('keeps the first and the last step, and as many from the start as fit, for the rest', () => {
    // First, last and one more, and a "+N" for the others: 3 * 50 + 30 + 3 * 10 = 210.
    expect(fit({ available: 220 })).toEqual([true, true, false, false, true]);
  });

  it('keeps the steps where a problem happened before the others', () => {
    expect(fit({ available: 220, markedSteps: new Set([3]) })).toEqual([
      true,
      false,
      false,
      true,
      true,
    ]);
  });

  it('counts a "+N" for each run of steps left out', () => {
    const seven = { stepWidths: [50, 50, 50, 50, 50, 50, 50], markedSteps: new Set([2, 4]) };
    // Four steps and a "+N" for each of the three runs between them: 4 * 50 + 3 * 30 + 6 * 10.
    expect(fit({ ...seven, available: 350 })).toEqual([
      true,
      false,
      true,
      false,
      true,
      false,
      true,
    ]);
    // A pixel less and the second marked step gives way to the first steps.
    expect(fit({ ...seven, available: 340 })).toEqual([true, true, true, true, false, false, true]);
  });

  it('draws the first and the last step whatever the room', () => {
    expect(fit({ available: 10 })).toEqual([true, false, false, false, true]);
  });

  it('draws a single step', () => {
    expect(fit({ stepWidths: [400], available: 100 })).toEqual([true]);
  });

  it('draws nothing for no steps', () => {
    expect(fit({ stepWidths: [] })).toEqual([]);
  });
});
