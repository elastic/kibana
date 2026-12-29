/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunnelLayoutInput, FunnelStep } from './funnel_layout';
import {
  computeFunnelLayout,
  DEFAULT_HEIGHT,
  getDefaultHeight,
  getMinWidth,
  ROW_HEIGHT,
  toFunnelNode,
} from './funnel_layout';

const STEPS: FunnelStep[] = [
  { label: '/department/sofas', value: 1000 },
  { label: 'click on ADD TO CART', value: 600 },
  { label: '/cart', value: 300 },
  { label: '/checkout', value: 300 },
];

const layoutOf = (overrides: Partial<FunnelLayoutInput> = {}) =>
  computeFunnelLayout({
    steps: STEPS,
    orientation: 'horizontal',
    align: 'start',
    width: 800,
    height: 400,
    ...overrides,
  });

describe('computeFunnelLayout', () => {
  it('works out the share of the first and of the previous step and what each step lost', () => {
    const [sofas, cart, view, checkout] = layoutOf().steps;

    expect(sofas).toMatchObject({ value: 1000, ofFirst: 1, ofPrevious: 1, dropoff: 0 });
    expect(cart).toMatchObject({ ofFirst: 0.6, ofPrevious: 0.6, dropoff: 400, dropoffRatio: 0.4 });
    expect(view).toMatchObject({ ofFirst: 0.3, ofPrevious: 0.5, dropoff: 300, dropoffRatio: 0.5 });
    expect(checkout).toMatchObject({ ofFirst: 0.3, ofPrevious: 1, dropoff: 0, dropoffRatio: 0 });
  });

  it('counts a value that is not a positive number as zero', () => {
    const [, nan, negative] = layoutOf({
      steps: [
        { label: 'a', value: 10 },
        { label: 'b', value: NaN },
        { label: 'c', value: -5 },
      ],
    }).steps;

    expect(nan).toMatchObject({ value: 0, ofFirst: 0, dropoff: 10 });
    expect(negative).toMatchObject({ value: 0, ofPrevious: 0, dropoff: 0 });
  });

  it('shares of zero when the first step has nobody in it', () => {
    const { steps } = layoutOf({
      steps: [
        { label: 'a', value: 0 },
        { label: 'b', value: 0 },
      ],
    });

    expect(steps.map(({ ofFirst, ofPrevious }) => [ofFirst, ofPrevious])).toEqual([
      [0, 0],
      [0, 0],
    ]);
    // A step nobody reached is still there, as a line.
    expect(steps.every(({ bar }) => bar.height === 2)).toBe(true);
  });

  describe('horizontal', () => {
    it('divides the width into equal columns that are as tall as the chart', () => {
      const { steps } = layoutOf();

      expect(steps.map(({ node }) => node)).toEqual([
        { x: 0, y: 0, width: 200, height: 400 },
        { x: 200, y: 0, width: 200, height: 400 },
        { x: 400, y: 0, width: 200, height: 400 },
        { x: 600, y: 0, width: 200, height: 400 },
      ]);
    });

    it('makes the thickness of a bar its share of the thickest one', () => {
      const [first, second, third] = layoutOf().steps;

      expect(first.bar.height).toBeGreaterThan(0);
      expect(second.bar.height / first.bar.height).toBeCloseTo(0.6, 2);
      expect(third.bar.height / first.bar.height).toBeCloseTo(0.3, 2);
    });

    it('keeps a bar of a step that somebody reached thick enough to be picked', () => {
      const [, tiny] = layoutOf({
        steps: [
          { label: 'a', value: 1_000_000 },
          { label: 'b', value: 1 },
        ],
      }).steps;

      expect(tiny.bar.height).toBeGreaterThanOrEqual(3);
    });

    it('puts the names and counts above the flow, and keeps the flow in the chart', () => {
      const [first] = layoutOf().steps;

      expect(first.header.y + first.header.height).toBeLessThanOrEqual(first.bar.y);
      expect(first.bar.y + first.bar.height).toBeLessThanOrEqual(400);
    });

    it('has room for the share of the previous step on a bar that is big enough, but the first', () => {
      const [first, second, thin] = layoutOf({
        steps: [
          { label: 'a', value: 1000 },
          { label: 'b', value: 500 },
          { label: 'c', value: 2 },
        ],
      }).steps;

      expect(first.hasBarLabel).toBe(false);
      expect(second.hasBarLabel).toBe(true);
      expect(thin.bar.height).toBeLessThan(22);
      expect(thin.hasBarLabel).toBe(false);
    });

    it('writes the share a step lost on what it lost when that is big enough to hold it', () => {
      const [first, cart] = layoutOf({ align: 'start' }).steps;

      expect(first.dropoffLabel).toBeNull();
      expect(cart.isDropoffLabelInside).toBe(true);
      // On the strip of the ghost that is after the bar.
      expect(cart.dropoffLabel?.x).toBe(cart.bar.x);
      expect(cart.dropoffLabel?.y).toBe(cart.bar.y + cart.bar.height);
      expect(cart.dropoffLabel?.width).toBe(cart.bar.width);
    });

    it('puts the share a step lost beside what it lost when that is too thin: after the bar, below it', () => {
      // The bar is short, so there is room under it for the label.
      const [, , thin] = layoutOf({
        align: 'start',
        steps: [
          { label: 'a', value: 1000 },
          { label: 'b', value: 400 },
          { label: 'c', value: 380 },
        ],
      }).steps;

      expect(thin.isDropoffLabelInside).toBe(false);
      expect(thin.dropoffLabel?.x).toBeGreaterThan(thin.bar.x + thin.bar.width);
      expect(thin.dropoffLabel?.y).toBe(thin.bar.y + thin.bar.height);
      expect((thin.dropoffLabel?.x ?? 0) + (thin.dropoffLabel?.width ?? 0)).toBeLessThanOrEqual(
        thin.node.width
      );
    });

    it('writes the share on the strip before the bar when aligned to the end, and beside it above the bar when too thin', () => {
      const [, cart] = layoutOf({ align: 'end' }).steps;
      expect(cart.isDropoffLabelInside).toBe(true);
      expect((cart.dropoffLabel?.y ?? 0) + (cart.dropoffLabel?.height ?? 0)).toBeLessThanOrEqual(
        cart.bar.y + 0.01
      );

      const [, , thin] = layoutOf({
        align: 'end',
        steps: [
          { label: 'a', value: 1000 },
          { label: 'b', value: 400 },
          { label: 'c', value: 380 },
        ],
      }).steps;
      expect(thin.isDropoffLabelInside).toBe(false);
      expect((thin.dropoffLabel?.y ?? 0) + (thin.dropoffLabel?.height ?? 0)).toBeLessThanOrEqual(
        thin.bar.y
      );
      expect(thin.dropoffLabel?.y).toBeGreaterThanOrEqual(thin.header.height);
    });

    it('marks the step that lost the most, when two steps or more lost any', () => {
      const { steps } = layoutOf();

      // 400 of the first, 300 of the second, and nobody lost on the way to the last.
      expect(steps.map(({ isLargestDropoff }) => isLargestDropoff)).toEqual([
        false,
        true,
        false,
        false,
      ]);
    });

    it('does not mark the biggest share when it is that of a few', () => {
      const { steps } = layoutOf({
        steps: [
          { label: 'a', value: 963 },
          { label: 'b', value: 228 },
          { label: 'c', value: 43 },
          { label: 'd', value: 5 },
          { label: 'e', value: 0 },
        ],
      });

      // The last lost all of the 5 that reached it, but the first lost 735.
      expect(steps.map(({ isLargestDropoff }) => isLargestDropoff)).toEqual([
        false,
        true,
        false,
        false,
        false,
      ]);
    });

    it('marks the step that lost the biggest share when steps lost as many', () => {
      const { steps } = layoutOf({
        steps: [
          { label: 'a', value: 1000 },
          { label: 'b', value: 700 },
          { label: 'c', value: 400 },
          { label: 'd', value: 100 },
        ],
      });

      // Each lost 300, of 1000, of 700 and of 400.
      expect(steps.map(({ isLargestDropoff }) => isLargestDropoff)).toEqual([
        false,
        false,
        false,
        true,
      ]);
    });

    it('marks no step when only one of them lost anybody', () => {
      const { steps } = layoutOf({
        steps: [
          { label: 'a', value: 1000 },
          { label: 'b', value: 500 },
          { label: 'c', value: 500 },
        ],
      });

      expect(steps.some(({ isLargestDropoff }) => isLargestDropoff)).toBe(false);
    });

    it('keeps the share a step lost in the chart when its bar is nearly as thick as the one before', () => {
      const { steps } = layoutOf({
        steps: [
          { label: 'a', value: 1000 },
          { label: 'b', value: 990 },
        ],
      });

      const label = steps[1].dropoffLabel;
      expect((label?.y ?? 0) + (label?.height ?? 0)).toBeLessThanOrEqual(400);
    });

    it('keeps the top of every bar on one line, and what a step lost below its bar, when aligned to the start', () => {
      const { steps } = layoutOf({ align: 'start' });

      expect(new Set(steps.map(({ bar }) => bar.y)).size).toBe(1);
      const [, cart] = steps;
      expect(cart.lost).not.toBeNull();
      // The step lost 40% of the previous one: the room it left is after the bar.
      expect(cart.lost?.y).toBe(cart.bar.y);
      expect(cart.lost?.height).toBeCloseTo(steps[0].bar.height, 2);
    });

    it('keeps the bottom of every bar on one line when aligned to the end', () => {
      const { steps } = layoutOf({ align: 'end' });

      expect(new Set(steps.map(({ bar }) => bar.y + bar.height)).size).toBe(1);
    });

    it('centers the bars on one line when aligned to the center', () => {
      const { steps } = layoutOf({ align: 'center' });

      expect(new Set(steps.map(({ bar }) => bar.y + bar.height / 2)).size).toBe(1);
    });

    it('has no room lost by the first step, nor by a step that lost nobody', () => {
      const { steps } = layoutOf();

      expect(steps[0].lost).toBeNull();
      expect(steps[3].lost).toBeNull();
    });

    it('draws a flow from each bar to the next one but not after the last', () => {
      const { steps } = layoutOf();

      expect(steps.map(({ flow }) => flow !== null)).toEqual([true, true, true, false]);
      // It spans the room between the end of a bar and the start of the next one.
      expect(steps[0].flow?.from).toBeLessThan(steps[0].flow?.to ?? 0);
      expect(steps[0].flow?.to).toBe(steps[1].node.x + steps[1].bar.x);
      expect(steps[0].flow?.fill).toMatch(/^M[\d. ]+C.+Z$/);
    });

    it('draws a step nobody reached as a line, below the ghost of what it lost', () => {
      const [, empty] = layoutOf({
        steps: [
          { label: 'a', value: 100 },
          { label: 'b', value: 0 },
        ],
      }).steps;

      expect(empty.bar.height).toBe(2);
      expect(empty.dropoff).toBe(100);
      expect(empty.lost?.height).toBeGreaterThan(empty.bar.height);
    });

    it('draws no flow from or to a step nobody reached', () => {
      const { steps } = layoutOf({
        steps: [
          { label: 'a', value: 100 },
          { label: 'b', value: 0 },
          { label: 'c', value: 0 },
          { label: 'd', value: 50 },
        ],
      });

      expect(steps.map(({ flow }) => flow)).toEqual([null, null, null, null]);
    });

    it('draws the edges of the flow that are free: one when aligned to a side, two at the center', () => {
      const count = (align: 'start' | 'center' | 'end') =>
        (layoutOf({ align }).steps[0].flow?.edges.match(/M/g) ?? []).length;

      expect(count('start')).toBe(1);
      expect(count('end')).toBe(1);
      expect(count('center')).toBe(2);
    });
  });

  describe('vertical', () => {
    const vertical = (overrides: Partial<FunnelLayoutInput> = {}) =>
      layoutOf({ orientation: 'vertical', width: 800, height: 4 * ROW_HEIGHT, ...overrides });

    it('divides the height into equal rows that are as wide as the chart', () => {
      const { steps } = vertical();

      expect(steps.map(({ node }) => node)).toEqual(
        [0, 1, 2, 3].map((i) => ({ x: 0, y: i * ROW_HEIGHT, width: 800, height: ROW_HEIGHT }))
      );
    });

    it('makes the thickness of a bar its width, and puts the names before it and what was lost after it', () => {
      const [first, second] = vertical().steps;

      expect(second.bar.width / first.bar.width).toBeCloseTo(0.6, 2);
      expect(first.header.x + first.header.width).toBeLessThanOrEqual(first.bar.x);
      // What the second step lost is the ghost of the first bar, after the second one: the share is on it.
      expect(second.isDropoffLabelInside).toBe(true);
      expect(second.dropoffLabel?.x).toBe(second.bar.x + second.bar.width);
      expect((second.dropoffLabel?.x ?? 0) + (second.dropoffLabel?.width ?? 0)).toBeCloseTo(
        (second.lost?.x ?? 0) + (second.lost?.width ?? 0),
        1
      );
      expect(first.bar.x + first.bar.width).toBeLessThanOrEqual(800);
    });

    it('keeps the left of every bar on one line when aligned to the start', () => {
      const { steps } = vertical({ align: 'start' });

      expect(new Set(steps.map(({ bar }) => bar.x)).size).toBe(1);
    });

    it('writes the share beside what a step lost, on the line of its bar, when that is too thin to hold it', () => {
      const [, thin] = vertical({
        steps: [
          { label: 'a', value: 1000 },
          { label: 'b', value: 960 },
        ],
      }).steps;

      expect(thin.isDropoffLabelInside).toBe(false);
      expect(thin.dropoffLabel?.x).toBeGreaterThan((thin.lost?.x ?? 0) + (thin.lost?.width ?? 0));
      expect(thin.dropoffLabel?.y).toBe(thin.bar.y);
      expect((thin.dropoffLabel?.x ?? 0) + (thin.dropoffLabel?.width ?? 0)).toBeLessThanOrEqual(
        thin.node.width
      );
    });

    it('positions a bar inside its own row', () => {
      const { steps } = vertical();

      steps.forEach(({ bar, node }) => {
        expect(bar.y).toBeGreaterThanOrEqual(0);
        expect(bar.y + bar.height).toBeLessThanOrEqual(node.height);
      });
    });
  });

  it('lays out nothing for no steps', () => {
    expect(layoutOf({ steps: [] }).steps).toEqual([]);
  });
});

describe('getMinWidth', () => {
  it('gives each column of a horizontal funnel the room its name and numbers need', () => {
    expect(getMinWidth('horizontal', 3)).toBe(3 * 140);
    expect(getMinWidth('horizontal', 12)).toBe(12 * 140);
    expect(getMinWidth('horizontal', 0)).toBe(140);
  });

  it('keeps a vertical funnel as wide as its names, bars and drop-offs need, whatever its steps', () => {
    expect(getMinWidth('vertical', 3)).toBe(400);
    expect(getMinWidth('vertical', 30)).toBe(400);
  });
});

describe('toFunnelNode', () => {
  const [sofas, cart, view] = layoutOf().steps;

  it('makes the node of the bar of a step', () => {
    expect(toFunnelNode(cart, 'step')).toEqual({
      id: 'retained:1',
      depth: 1,
      index: 1,
      series: 'retained',
      label: 'click on ADD TO CART',
      value: 600,
      percentage: { prev: 0.6, first: 0.6 },
      datum: STEPS[1],
    });
    expect(toFunnelNode(sofas, 'step')).toMatchObject({
      series: 'retained',
      value: 1000,
      percentage: { prev: 1, first: 1 },
    });
  });

  it('makes the node of what a step lost, with its shares of the previous and the first step', () => {
    expect(toFunnelNode(view, 'dropoff')).toEqual({
      id: 'dropped:2',
      depth: 2,
      index: 2,
      series: 'dropped',
      label: '/cart',
      value: 300,
      percentage: { prev: 0.5, first: 0.3 },
      datum: STEPS[2],
    });
  });
});

describe('getDefaultHeight', () => {
  it('gives a horizontal funnel a fixed height and a vertical one a row for each step', () => {
    expect(getDefaultHeight('horizontal', 3)).toBe(DEFAULT_HEIGHT);
    expect(getDefaultHeight('vertical', 3)).toBe(3 * ROW_HEIGHT);
    expect(getDefaultHeight('vertical', 0)).toBe(ROW_HEIGHT);
  });
});
