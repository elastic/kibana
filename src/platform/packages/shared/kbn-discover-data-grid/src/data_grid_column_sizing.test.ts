/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataGridColumnSizing } from './data_grid_column';
import { createDataGridColumnHelper, getDataGridColumnSizing } from './data_grid_column';
import { resolveDataGridColumnWidths } from './data_grid_column_sizing';

interface Row {
  readonly id: string;
}

type Sizings = Readonly<Record<string, DataGridColumnSizing | undefined>>;

const columnHelper = createDataGridColumnHelper<Row>();
const createColumn = (id: string, sizing?: DataGridColumnSizing) =>
  columnHelper.accessor({
    id,
    header: id,
    sizing,
    getValue: (row) => row.id,
    getTextValue: ({ value }) => value,
    renderCell: ({ value }) => value,
  });

// The Doc Viewer's field column takes 30% of the width within 150–350px.
const docViewerSizing: Sizings = {
  name: { minWidth: 150, maxWidth: 350, grow: 3 },
  value: { minWidth: 100, grow: 7 },
};

describe('resolveDataGridColumnWidths', () => {
  it.each<{ description: string; sizings: Sizings; availableWidth: number; expected: number[] }>([
    {
      description: 'shares the width equally between columns without sizing',
      sizings: { a: undefined, b: undefined },
      availableWidth: 600,
      expected: [300, 300],
    },
    {
      description: 'shares the width by growth weight',
      sizings: docViewerSizing,
      availableWidth: 800,
      expected: [240, 560],
    },
    {
      description: 'freezes a column at its minimum and shares the rest',
      sizings: docViewerSizing,
      availableWidth: 400,
      expected: [150, 250],
    },
    {
      description: 'freezes a column at its maximum and shares the rest',
      sizings: docViewerSizing,
      availableWidth: 2000,
      expected: [350, 1650],
    },
    {
      description: 'keeps columns at their minimums when they do not fit',
      sizings: docViewerSizing,
      availableWidth: 200,
      expected: [150, 100],
    },
    {
      description: 'shares only the space left after the default widths',
      sizings: { time: { defaultWidth: 210, grow: 0 }, message: {} },
      availableWidth: 800,
      expected: [210, 590],
    },
    {
      description: 'leaves space unused when every column is at its maximum',
      sizings: { a: { maxWidth: 150 }, b: { maxWidth: 200 } },
      availableWidth: 800,
      expected: [150, 200],
    },
    {
      description: 'computes no narrower than 100px without a declared minimum',
      sizings: { a: undefined, b: undefined },
      availableWidth: 120,
      expected: [100, 100],
    },
    {
      description: 'lets a default or maximum width below 100px set the minimum',
      sizings: { control: { defaultWidth: 32, grow: 0 }, icon: { maxWidth: 24 } },
      availableWidth: 0,
      expected: [32, 24],
    },
    {
      description: 'rounds down to whole pixels, so the total never exceeds the available width',
      sizings: { a: undefined, b: undefined, c: undefined },
      availableWidth: 500.6,
      expected: [166, 166, 166],
    },
    {
      description: 'takes no resized width from properties every object inherits',
      sizings: { constructor: undefined, toString: undefined },
      availableWidth: 600,
      expected: [300, 300],
    },
  ])('$description', ({ sizings, availableWidth, expected }) => {
    const columns = Object.entries(sizings).map(([id, sizing]) => ({
      id,
      sizing: getDataGridColumnSizing(createColumn(id, sizing)),
    }));

    expect(resolveDataGridColumnWidths(columns, {}, availableWidth)).toEqual(expected);
  });
});

describe('column sizing validation', () => {
  it.each<{ sizing: DataGridColumnSizing; message: string }>([
    {
      sizing: { defaultWidth: Infinity },
      message: 'finite, non-negative defaultWidth, not Infinity',
    },
    { sizing: { grow: NaN }, message: 'finite, non-negative grow, not NaN' },
    { sizing: { minWidth: -1 }, message: 'finite, non-negative minWidth, not -1' },
  ])('rejects $sizing', ({ sizing, message }) => {
    expect(() => createColumn('name', sizing)).toThrow(
      `Data grid column "name" needs a ${message}.`
    );
  });

  it('rejects a minimum width above the maximum width', () => {
    expect(() => createColumn('name', { minWidth: 300, maxWidth: 200 })).toThrow(
      'Data grid column "name" has a minWidth (300) above its maxWidth (200).'
    );
  });
});
