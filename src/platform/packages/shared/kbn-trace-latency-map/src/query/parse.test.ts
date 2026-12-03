/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { addCellsToGrid, addTableToGrid, createEmptyGrid, getCellKey } from './parse';

const table = (values: number[][]) => ({
  columns: ['xi', 'yi', 'spans', 'failed'].map((name) => ({ name, type: 'long' })),
  values,
});

describe('addTableToGrid', () => {
  it('reads a cell per row and tracks the fullest', () => {
    const grid = addTableToGrid(
      createEmptyGrid(10),
      table([
        [1, 2, 5, 1],
        [3, 4, 9, 0],
      ])
    );
    expect(grid.cells.get(getCellKey(1, 2, 10))).toEqual({ xi: 1, yi: 2, spans: 5, failed: 1 });
    expect(grid.maxSpans).toBe(9);
  });

  it('adds the sampled part of a range, scaled, to its exact part', () => {
    const exact = addTableToGrid(createEmptyGrid(10), table([[1, 2, 3, 3]]));
    const grid = addTableToGrid(
      exact,
      table([
        [1, 2, 10, 0],
        [5, 5, 4, 1],
      ]),
      4
    );
    expect(grid.cells.get(getCellKey(1, 2, 10))).toEqual({ xi: 1, yi: 2, spans: 43, failed: 3 });
    expect(grid.cells.get(getCellKey(5, 5, 10))).toEqual({ xi: 5, yi: 5, spans: 16, failed: 4 });
    expect(grid.maxSpans).toBe(43);
  });

  it('ignores cells outside the grid', () => {
    const grid = addTableToGrid(
      createEmptyGrid(10),
      table([
        [10, 0, 1, 0],
        [-1, 0, 1, 0],
        [0, 99, 1, 0],
      ])
    );
    expect(grid.cells.size).toBe(0);
  });
});

describe('addCellsToGrid', () => {
  it('makes the grid the table of the same cells would', () => {
    const rows = [
      [1, 2, 5, 1],
      [3, 4, 9, 0],
    ];
    const cells = rows.map(([xi, yi, spans, failed]) => ({ xi, yi, spans, failed }));
    expect(addCellsToGrid(createEmptyGrid(10), cells)).toEqual(
      addTableToGrid(createEmptyGrid(10), table(rows))
    );
  });

  it('ignores cells outside the grid and never counts more failed than spans', () => {
    const grid = addCellsToGrid(createEmptyGrid(10), [
      { xi: 10, yi: 0, spans: 1, failed: 0 },
      { xi: 0, yi: 99, spans: 1, failed: 0 },
      { xi: 2, yi: 3, spans: 4, failed: 6 },
      // An empty bucket of an aggregation: not a cell of the map.
      { xi: 5, yi: 5, spans: 0, failed: 0 },
    ]);
    expect([...grid.cells.values()]).toEqual([{ xi: 2, yi: 3, spans: 4, failed: 4 }]);
  });
});
