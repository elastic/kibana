/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { COLUMN_WIDTH, columnLayout, columnsForGroup } from './knowledge_list';
import { flyoutWidths } from './entry_flyout';

describe('columnLayout', () => {
  it('shows every column when there is room', () => {
    expect(columnLayout(1100)).toEqual({
      columns: ['title', 'type', 'confidence', 'sources', 'foundIn', 'updated', 'related'],
      compact: false,
    });
  });

  it('drops related, updated, found in and sources, in that order, as the panel narrows, never starving the title', () => {
    expect(columnLayout(800).columns).toEqual([
      'title',
      'type',
      'confidence',
      'sources',
      'foundIn',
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

describe('columnsForGroup', () => {
  const all = ['title', 'type', 'confidence', 'sources', 'foundIn', 'updated', 'related'];
  it('keeps every column when not grouped, or grouped by team or service', () => {
    expect(columnsForGroup(1100)).toEqual(all);
    expect(columnsForGroup(1100, 'team')).toEqual(all);
    expect(columnsForGroup(1100, 'service')).toEqual(all);
  });

  it.each([
    ['type', 'type'],
    ['confidence', 'confidence'],
    ['source', 'sources'],
    ['investigation', 'foundIn'],
  ] as const)('leaves out the column a list grouped by %s repeats', (dimension, column) => {
    expect(columnsForGroup(1100, dimension)).toEqual(all.filter((key) => key !== column));
  });

  it('gives the freed width to the title and keeps more columns at the same width', () => {
    expect(columnsForGroup(700, 'type')).toEqual(['title', 'confidence', 'sources', 'foundIn']);
    expect(columnLayout(430, ['type', 'confidence']).compact).toBe(false);
  });
});

describe('flyoutWidths', () => {
  it('starts at about 40% of the window, at least 520 where there is room', () => {
    expect(flyoutWidths(1600)).toMatchObject({ size: 640, minWidth: 520 });
  });

  it('never starts so wide that the content beside it keeps under about 420px', () => {
    const { size } = flyoutWidths(1270);
    expect(1270 - 380 - size).toBeGreaterThanOrEqual(420);
  });

  it('can be dragged wide enough for the related sections to move beside the content', () => {
    // The side column needs a body of about 900px; at 1600px the flyout may reach 1000.
    expect(flyoutWidths(1600).maxWidth).toBeGreaterThan(900);
  });
});
