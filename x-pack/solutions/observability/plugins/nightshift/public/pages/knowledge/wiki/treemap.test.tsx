/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import {
  OTHER_KEY,
  colorIndexFor,
  detailFor,
  readableTextColor,
  squarify,
  withOtherTile,
} from './treemap_layout';
import { TreemapView, type TreemapTile } from './treemap_view';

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

describe('TreemapView', () => {
  const tiles: TreemapTile[] = [
    {
      value: 'runbook',
      label: 'Runbooks',
      breakdown: { count: 13, high: 8, medium: 0, low: 5 },
      top: ['A', 'B'],
    },
    {
      value: 'alert',
      label: 'Alerts',
      breakdown: { count: 11, high: 2, medium: 3, low: 6 },
      top: [],
    },
    {
      value: 'query',
      label: 'Queries',
      breakdown: { count: 0, high: 0, medium: 0, low: 0 },
      top: [],
    },
  ];
  const renderView = (
    selected: string[],
    handlers: Partial<React.ComponentProps<typeof TreemapView>> = {}
  ) =>
    render(
      <EuiProvider>
        <I18nProvider>
          <TreemapView
            dimension="type"
            tiles={tiles}
            selected={selected}
            total={24}
            height={400}
            onDimensionChange={jest.fn()}
            onToggle={jest.fn()}
            onViewEntries={jest.fn()}
            {...handlers}
          />
        </I18nProvider>
      </EuiProvider>
    );

  it('draws a tile per type with results, and none for empty ones', () => {
    renderView([]);
    expect(screen.getByTestId('nightshiftKnowledgeTreemapTile-runbook')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(screen.getByTestId('nightshiftKnowledgeTreemapTile-alert')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftKnowledgeTreemapTile-query')).not.toBeInTheDocument();
  });

  it('applies a filter when a tile is clicked, and removes it when a selected tile is clicked', () => {
    const onToggle = jest.fn();
    const { rerender } = renderView([], { onToggle });
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeTreemapTile-runbook'));
    expect(onToggle).toHaveBeenCalledWith('runbook');
    rerender(
      <EuiProvider>
        <I18nProvider>
          <TreemapView
            dimension="type"
            tiles={tiles}
            selected={['runbook']}
            total={24}
            height={400}
            onDimensionChange={jest.fn()}
            onToggle={onToggle}
            onViewEntries={jest.fn()}
          />
        </I18nProvider>
      </EuiProvider>
    );
    expect(screen.getByTestId('nightshiftKnowledgeTreemapTile-runbook')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeTreemapTile-runbook'));
    expect(onToggle).toHaveBeenLastCalledWith('runbook');
  });

  it('offers every grouping and switches between them', () => {
    const onDimensionChange = jest.fn();
    renderView([], { onDimensionChange });
    for (const id of ['type', 'team', 'service', 'confidence', 'source']) {
      expect(screen.getByTestId(`nightshiftKnowledgeTreemapBy-${id}`)).toBeInTheDocument();
    }
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeTreemapBy-team'));
    expect(onDimensionChange).toHaveBeenCalledWith('team');
  });
});
