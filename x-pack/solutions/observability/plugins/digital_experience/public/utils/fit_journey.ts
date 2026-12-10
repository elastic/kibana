/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface JourneyFit {
  /** The width of each step as it is drawn in full. */
  stepWidths: readonly number[];
  /** The width between two steps, and of the "+N" that stands in for steps left out. */
  separatorWidth: number;
  badgeWidth: number;
  /** The width of the row. */
  available: number;
  /** The steps where a problem happened, which are kept before the others. */
  markedSteps: ReadonlySet<number>;
}

const widthOf = (
  visible: readonly boolean[],
  { stepWidths, separatorWidth, badgeWidth }: JourneyFit
): number => {
  let shown = 0;
  let runs = 0;
  let width = 0;
  visible.forEach((isVisible, index) => {
    if (isVisible) {
      shown += 1;
      width += stepWidths[index];
    } else if (index === 0 || visible[index - 1]) {
      runs += 1;
    }
  });
  const rendered = shown + runs;
  return width + runs * badgeWidth + Math.max(0, rendered - 1) * separatorWidth;
};

/**
 * Which steps of a journey to draw: all of them when they fit the row, else the first and the last
 * step, the steps where a problem happened and as many others, from the start, as the row holds.
 * The steps left out are drawn as "+N".
 */
export const fitJourney = (fit: JourneyFit): boolean[] => {
  const { stepWidths, available, markedSteps } = fit;
  const count = stepWidths.length;
  const all = new Array<boolean>(count).fill(true);
  if (count === 0 || available <= 0 || widthOf(all, fit) <= available) {
    return all;
  }
  const visible = new Array<boolean>(count).fill(false);
  visible[0] = true;
  visible[count - 1] = true;
  const middle = Array.from({ length: Math.max(0, count - 2) }, (_, index) => index + 1);
  const candidates = [
    ...middle.filter((index) => markedSteps.has(index)),
    ...middle.filter((index) => !markedSteps.has(index)),
  ];
  for (const index of candidates) {
    visible[index] = true;
    if (widthOf(visible, fit) > available) {
      visible[index] = false;
    }
  }
  return visible;
};
