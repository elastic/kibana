/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { COLUMN_WIDTH, columnLayout } from './knowledge_list';
import { flyoutWidths } from './entry_flyout';

describe('columnLayout', () => {
  it('shows every column when there is room', () => {
    expect(columnLayout(1100)).toEqual({
      columns: ['title', 'type', 'confidence', 'sources', 'updated', 'related'],
      compact: false,
    });
  });

  it('drops related, then updated, then sources as the panel narrows, never starving the title', () => {
    expect(columnLayout(800).columns).toEqual([
      'title',
      'type',
      'confidence',
      'sources',
      'updated',
    ]);
    expect(columnLayout(700).columns).toEqual(['title', 'type', 'confidence', 'sources']);
    expect(columnLayout(560).columns).toEqual(['title', 'type', 'confidence']);
    for (const width of [300, 420, 520, 560, 700, 900, 1200]) {
      const { columns } = columnLayout(width);
      const used = columns
        .filter((key) => key !== 'title')
        .reduce((total, key) => total + COLUMN_WIDTH[key as 'type'], 0);
      expect(width - used).toBeGreaterThanOrEqual(Math.min(width, COLUMN_WIDTH.title));
    }
  });

  it('puts type and confidence under the title when they do not fit as columns', () => {
    expect(columnLayout(420)).toEqual({ columns: ['title'], compact: true });
    expect(columnLayout(300).columns).toEqual(['title']);
  });
});

describe('flyoutWidths', () => {
  it('is about 40% of the window, at least 520 where there is room', () => {
    expect(flyoutWidths(1600)).toMatchObject({ size: 640, minWidth: 520, maxWidth: 800 });
  });

  it('never leaves the content under about 420px', () => {
    const { maxWidth } = flyoutWidths(1270);
    expect(1270 - 380 - maxWidth).toBeGreaterThanOrEqual(410);
  });
});
