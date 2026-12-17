/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JourneyColumn, JourneyLink } from './journey_layout';
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  COLUMN_GAP,
  HEADER_HEIGHT,
  ROW_GAP,
  computeJourneyLayout,
  getLinkId,
} from './journey_layout';

const COLUMNS: JourneyColumn[] = [
  {
    id: 'before',
    title: '1 step before',
    value: 12,
    nodes: [
      { id: 'home', kind: 'Viewed page', label: 'Cloud - Home', value: 8 },
      { id: 'other-before', kind: 'Other', label: '4 more events', value: 4, isOther: true },
    ],
  },
  {
    id: 'step',
    title: 'Step',
    value: 12,
    nodes: [{ id: 'cart', kind: 'Viewed page', label: '/cart', value: 12 }],
  },
  {
    id: 'after',
    title: '1 step after',
    value: 10,
    nodes: [
      { id: 'checkout', kind: 'Viewed page', label: '/checkout', value: 6 },
      { id: 'help', kind: 'Viewed page', label: '/help', value: 3 },
      { id: 'other-after', kind: 'Other', label: '1 more event', value: 1, isOther: true },
    ],
  },
];

const LINKS: JourneyLink[] = [
  { source: 'home', target: 'cart', value: 8 },
  { source: 'other-before', target: 'cart', value: 4 },
  { source: 'cart', target: 'help', value: 3 },
  { source: 'cart', target: 'checkout', value: 6 },
  { source: 'cart', target: 'other-after', value: 1 },
];

const nodeOf = (layout: ReturnType<typeof computeJourneyLayout>, id: string) => {
  const found = layout.nodes.find(({ node }) => node.id === id);
  if (!found) {
    throw new Error(`no node ${id}`);
  }
  return found;
};

describe('computeJourneyLayout', () => {
  it('puts each column to the right of the one before, with room for the links between them', () => {
    const layout = computeJourneyLayout(COLUMNS, LINKS);

    expect(nodeOf(layout, 'home').rect.x).toBe(0);
    expect(nodeOf(layout, 'cart').rect.x).toBe(CARD_WIDTH + COLUMN_GAP);
    expect(nodeOf(layout, 'checkout').rect.x).toBe(2 * (CARD_WIDTH + COLUMN_GAP));
  });

  it('stacks the nodes of a column in the order they are given, under its header', () => {
    const layout = computeJourneyLayout(COLUMNS, LINKS);
    const [home, other] = ['home', 'other-before'].map((id) => nodeOf(layout, id).rect);

    expect(home.y).toBeGreaterThanOrEqual(HEADER_HEIGHT);
    expect(other.y).toBe(home.y + CARD_HEIGHT + ROW_GAP);
    expect(layout.columns.map(({ header }) => header.x)).toEqual(
      layout.columns.map((_, index) => index * (CARD_WIDTH + COLUMN_GAP))
    );
  });

  it('is as wide as its columns and as tall as the longest one', () => {
    const { width, height } = computeJourneyLayout(COLUMNS, LINKS);

    expect(width).toBe(3 * CARD_WIDTH + 2 * COLUMN_GAP);
    expect(height).toBeGreaterThan(HEADER_HEIGHT + 3 * CARD_HEIGHT + 2 * ROW_GAP);
    expect(computeJourneyLayout([], [])).toMatchObject({ width: 0, height: 0, nodes: [] });
  });

  it('makes a link as thick as its sessions, on one scale for all of them', () => {
    const { links } = computeJourneyLayout(COLUMNS, LINKS);
    const thickness = (source: string, target: string) =>
      links.find((link) => link.id === getLinkId({ source, target }))?.thickness ?? 0;

    expect(thickness('cart', 'checkout')).toBeCloseTo(2 * thickness('cart', 'help'), 1);
    expect(thickness('home', 'cart')).toBeCloseTo(2 * thickness('other-before', 'cart'), 1);
    // The biggest node's sessions fill its card, less its padding.
    expect(thickness('home', 'cart') + thickness('other-before', 'cart')).toBeLessThanOrEqual(
      CARD_HEIGHT
    );
    expect(thickness('cart', 'other-after')).toBeGreaterThanOrEqual(2);
  });

  it('stacks the links of a card inside it, from the top, in the order of the rows they go to', () => {
    const layout = computeJourneyLayout(COLUMNS, LINKS);
    const { outgoing } = nodeOf(layout, 'cart');

    expect(outgoing.map(({ linkId }) => linkId)).toEqual([
      getLinkId({ source: 'cart', target: 'checkout' }),
      getLinkId({ source: 'cart', target: 'help' }),
      getLinkId({ source: 'cart', target: 'other-after' }),
    ]);
    outgoing.forEach((handle, index) => {
      expect(handle.y).toBeGreaterThanOrEqual(0);
      expect(handle.y + handle.height).toBeLessThanOrEqual(CARD_HEIGHT);
      if (index > 0) {
        const previous = outgoing[index - 1];
        expect(handle.y).toBeCloseTo(previous.y + previous.height, 1);
      }
    });
  });

  it('stacks the links that reach a card in the order of the rows they come from', () => {
    const layout = computeJourneyLayout(COLUMNS, LINKS);

    expect(nodeOf(layout, 'cart').incoming.map(({ linkId }) => linkId)).toEqual([
      getLinkId({ source: 'home', target: 'cart' }),
      getLinkId({ source: 'other-before', target: 'cart' }),
    ]);
    expect(nodeOf(layout, 'home').incoming).toEqual([]);
  });

  it('drops a link to a node that is not in the chart, and one that does not go forward', () => {
    const { links } = computeJourneyLayout(COLUMNS, [
      ...LINKS,
      { source: 'cart', target: 'missing', value: 5 },
      { source: 'checkout', target: 'cart', value: 5 },
      { source: 'help', target: 'help', value: 5 },
    ]);

    expect(links).toHaveLength(LINKS.length);
  });

  it('draws no link that nobody took, nor one with a value that is not a number', () => {
    const { links } = computeJourneyLayout(COLUMNS, [
      { source: 'home', target: 'cart', value: NaN },
      { source: 'other-before', target: 'cart', value: -3 },
      { source: 'cart', target: 'help', value: 0 },
    ]);

    expect(links).toEqual([]);
  });

  it('has no scale, and no links, when nobody went through any node', () => {
    const layout = computeJourneyLayout(
      [
        { id: 'a', title: 'A', value: 0, nodes: [{ id: 'x', kind: 'k', label: 'x', value: 0 }] },
        { id: 'b', title: 'B', value: 0, nodes: [{ id: 'y', kind: 'k', label: 'y', value: 0 }] },
      ],
      [{ source: 'x', target: 'y', value: 0 }]
    );

    expect(layout.links).toEqual([]);
  });
});
