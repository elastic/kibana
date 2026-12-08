/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  OTHER_KEY,
  colorIndexFor,
  detailFor,
  readableTextColor,
  squarify,
  withOtherTile,
} from './treemap_layout';

const items = [
  { key: 'memory', value: 58 },
  { key: 'services', value: 25 },
  { key: 'queries', value: 44 },
  { key: 'topics', value: 20 },
  { key: 'runbooks', value: 13 },
  { key: 'alerts', value: 11 },
  { key: 'glossary', value: 1 },
];

describe('squarify', () => {
  const width = 900;
  const height = 500;
  const rects = squarify(items, width, height);
  const total = items.reduce((sum, item) => sum + item.value, 0);

  it('gives every item a tile whose area is proportional to its value', () => {
    expect(rects).toHaveLength(items.length);
    for (const rect of rects) {
      const expected = (rect.value / total) * width * height;
      expect(rect.width * rect.height).toBeCloseTo(expected, 3);
    }
  });

  it('fills the rectangle and keeps tiles inside it without overlapping', () => {
    const area = rects.reduce((sum, rect) => sum + rect.width * rect.height, 0);
    expect(area).toBeCloseTo(width * height, 3);
    for (const rect of rects) {
      expect(rect.x).toBeGreaterThanOrEqual(-1e-9);
      expect(rect.y).toBeGreaterThanOrEqual(-1e-9);
      expect(rect.x + rect.width).toBeLessThanOrEqual(width + 1e-6);
      expect(rect.y + rect.height).toBeLessThanOrEqual(height + 1e-6);
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        expect(overlapX <= 1e-6 || overlapY <= 1e-6).toBe(true);
      }
    }
  });

  it('puts the biggest first and keeps tiles close to square', () => {
    expect(rects[0].key).toBe('memory');
    const worst = Math.max(
      ...rects
        .filter((r) => r.value > 5)
        .map((r) => Math.max(r.width / r.height, r.height / r.width))
    );
    expect(worst).toBeLessThan(4);
  });

  it('ignores empty items and handles no room', () => {
    expect(squarify([{ key: 'a', value: 0 }], 100, 100)).toEqual([]);
    expect(squarify(items, 0, 100)).toEqual([]);
    expect(squarify([{ key: 'only', value: 3 }], 120, 80)[0]).toMatchObject({
      x: 0,
      y: 0,
      width: 120,
      height: 80,
    });
  });
});

describe('withOtherTile', () => {
  it('folds the tail into one "other" tile, keeping the total', () => {
    const many = Array.from({ length: 20 }, (_, index) => ({
      key: `k${index}`,
      value: 20 - index,
    }));
    const { tiles, hidden } = withOtherTile(many, 900, 500, { limit: 12, minArea: 0 });
    expect(tiles).toHaveLength(13);
    expect(tiles.at(-1)).toMatchObject({
      key: OTHER_KEY,
      value: many.slice(12).reduce((s, i) => s + i.value, 0),
    });
    expect(hidden).toBe(8);
  });

  it('folds tiles too small to read, but never a single one on its own', () => {
    const { tiles, hidden } = withOtherTile(
      [
        { key: 'a', value: 900 },
        { key: 'b', value: 90 },
        { key: 'c', value: 1 },
        { key: 'd', value: 1 },
      ],
      400,
      300,
      { limit: 12, minArea: 3200 }
    );
    expect(tiles.map((tile) => tile.key)).toEqual(['a', 'b', OTHER_KEY]);
    expect(hidden).toBe(2);
    expect(
      withOtherTile(
        [
          { key: 'a', value: 5 },
          { key: 'b', value: 1 },
        ],
        400,
        300,
        { limit: 12, minArea: 3200 }
      ).hidden
    ).toBe(0);
  });
});

describe('helpers', () => {
  it('picks a detail level by tile size', () => {
    expect(detailFor(200, 120)).toBe('full');
    expect(detailFor(100, 40)).toBe('line');
    expect(detailFor(50, 30)).toBe('count');
  });

  it('picks readable text and stable colours', () => {
    expect(readableTextColor('#1a1c21')).toBe('#ffffff');
    expect(readableTextColor('#fef9d1')).toBe('#1a1c21');
    expect(colorIndexFor('team-cloud', 10)).toBe(colorIndexFor('team-cloud', 10));
    expect(colorIndexFor('team-cloud', 10)).toBeLessThan(10);
  });
});
