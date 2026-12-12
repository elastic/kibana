/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ESQL_MAX_ROWS, LATENCY_MAP_ROWS, MAX_TIME_BINS } from './duration_rows';
import { getTimeGrid, timeToEdge } from './time_grid';

describe('getTimeGrid', () => {
  const from = '2026-10-26T10:00:00.000Z';
  const to = '2026-10-26T11:00:00.000Z';

  it('has a whole number of milliseconds a column, so that a column edge is an exact timestamp', () => {
    expect(getTimeGrid(from, to, 60)).toEqual({
      fromMs: Date.parse(from),
      binMs: 60_000,
      bins: 60,
      endMs: Date.parse(to),
      startMs: Date.parse(from),
    });
    expect(Number.isInteger(getTimeGrid(from, to, 70).binMs)).toBe(true);
  });

  it('covers the range, and may reach past it by less than a column', () => {
    const grid = getTimeGrid(from, to, 70);
    const reach = grid.bins * grid.binMs - (grid.endMs - grid.fromMs);
    expect(reach).toBeGreaterThanOrEqual(0);
    expect(reach).toBeLessThan(grid.binMs);
  });

  it('keeps the real end of the range, whatever the columns reach', () => {
    expect(getTimeGrid(from, to, 70).endMs).toBe(Date.parse(to));
  });

  it('aligns the columns to multiples of their width, as the chart rasters time', () => {
    // A live range: "last 15 minutes" resolves to arbitrary milliseconds.
    const grid = getTimeGrid('2026-10-30T15:53:12.552Z', '2026-10-30T16:08:12.552Z', 120);
    expect(grid.fromMs % grid.binMs).toBe(0);
    // The first column starts at or before the range, never after it.
    const rawFromMs = Date.parse('2026-10-30T15:53:12.552Z');
    expect(grid.fromMs).toBeLessThanOrEqual(rawFromMs);
    expect(rawFromMs - grid.fromMs).toBeLessThan(grid.binMs);
    // The columns still cover the whole range, and the end stays the real end.
    expect(grid.fromMs + grid.bins * grid.binMs).toBeGreaterThanOrEqual(grid.endMs);
    expect(grid.endMs).toBe(Date.parse('2026-10-30T16:08:12.552Z'));
  });

  it('fits one grid row per cell under the ES|QL row limit, even when alignment adds a column', () => {
    // A misaligned range at the top tier: one second a column, the range starting mid-column.
    const misalignedFrom = '2026-10-26T10:00:00.500Z';
    const misalignedTo = new Date(Date.parse(misalignedFrom) + MAX_TIME_BINS * 1000).toISOString();
    const grid = getTimeGrid(misalignedFrom, misalignedTo, MAX_TIME_BINS);
    expect(grid.bins).toBe(MAX_TIME_BINS + 1);
    expect(grid.bins * LATENCY_MAP_ROWS).toBeLessThanOrEqual(ESQL_MAX_ROWS);
  });

  it('survives a range of nothing', () => {
    const grid = getTimeGrid(from, from, 60);
    expect(grid.bins).toBe(1);
    expect(grid.endMs).toBe(Date.parse(from) + 1);
  });

  describe('with a resolution of the data', () => {
    const MINUTE = 60_000;

    it('is the same grid without one, or with one of a millisecond', () => {
      expect(getTimeGrid(from, to, 70, 1)).toEqual(getTimeGrid(from, to, 70));
    });

    it('makes each column a whole number of it wide, with fewer columns than the target', () => {
      // An hour in 70 columns would be 51,429 ms a column: a minute is the least it can tell.
      const grid = getTimeGrid(from, to, 70, MINUTE);
      expect(grid.binMs).toBe(MINUTE);
      expect(grid.bins).toBe(60);
      // A day in 70 columns: 20.57 minutes each, rounded up to 21 whole ones.
      const day = getTimeGrid(from, '2026-10-27T10:00:00.000Z', 70, MINUTE);
      expect(day.binMs).toBe(21 * MINUTE);
      expect(day.bins).toBeLessThanOrEqual(70);
    });

    it('still aligns the columns and covers the range', () => {
      const grid = getTimeGrid('2026-10-30T15:53:12.552Z', '2026-10-30T16:08:12.552Z', 120, MINUTE);
      expect(grid.binMs).toBe(MINUTE);
      expect(grid.fromMs % MINUTE).toBe(0);
      expect(grid.fromMs).toBeLessThanOrEqual(grid.startMs);
      expect(grid.fromMs + grid.bins * grid.binMs).toBeGreaterThanOrEqual(grid.endMs);
      // 15:53 to 16:08 and 12 s: sixteen minutes hold a part of the range.
      expect(grid.bins).toBe(16);
    });

    it('has one column for a range shorter than it', () => {
      const grid = getTimeGrid(from, '2026-10-26T10:00:20.000Z', 60, MINUTE);
      expect(grid.binMs).toBe(MINUTE);
      expect(grid.bins).toBe(1);
    });
  });

  describe('timeToEdge', () => {
    it('is the plain position among the columns, while the columns are inside the range', () => {
      const grid = getTimeGrid(from, to, 60);
      expect(timeToEdge(grid, grid.fromMs)).toBe(0);
      expect(timeToEdge(grid, grid.fromMs + 90_000)).toBe(1.5);
      expect(timeToEdge(grid, grid.endMs)).toBe(60);
    });

    it('takes the start of the range as the first edge when the first column starts before it', () => {
      // A live range: aligning the columns puts the first one 5,052 ms before the range.
      const grid = getTimeGrid('2026-10-30T15:53:12.552Z', '2026-10-30T16:08:12.552Z', 120);
      expect(grid.fromMs).toBeLessThan(grid.startMs);
      expect(timeToEdge(grid, grid.startMs)).toBe(0);
      // A time before the range never falls before the first edge.
      expect(timeToEdge(grid, grid.fromMs)).toBe(0);
      // The middle of what the first column has, and the edge where the second column begins.
      const firstEnd = grid.fromMs + grid.binMs;
      expect(timeToEdge(grid, (grid.startMs + firstEnd) / 2)).toBeCloseTo(0.5);
      expect(timeToEdge(grid, firstEnd)).toBe(1);
    });

    it('takes the end of the range as the final edge when the last column reaches past it', () => {
      // One second in 85 columns of 12 ms: 84 columns, the last with 4 ms of range in its 12.
      const grid = getTimeGrid('2026-10-26T10:00:00.000Z', '2026-10-26T10:00:01.000Z', 85);
      expect(grid.binMs).toBe(12);
      expect(grid.bins).toBe(84);
      expect(grid.bins * grid.binMs).toBeGreaterThan(grid.endMs - grid.fromMs);
      expect(timeToEdge(grid, grid.endMs)).toBe(84);
      // The start of the last column, and the middle of what it has.
      expect(timeToEdge(grid, grid.fromMs + 83 * 12)).toBe(83);
      expect(timeToEdge(grid, grid.fromMs + 83 * 12 + 2)).toBeCloseTo(83.5);
    });

    it('does not go past the final edge for a time beyond the range', () => {
      const grid = getTimeGrid('2026-10-26T10:00:00.000Z', '2026-10-26T10:00:01.000Z', 85);
      expect(timeToEdge(grid, grid.endMs + 500)).toBe(84);
    });

    it('is continuous where the last column begins', () => {
      const grid = getTimeGrid('2026-10-26T10:00:00.000Z', '2026-10-26T10:00:01.000Z', 85);
      const start = grid.fromMs + 83 * 12;
      expect(timeToEdge(grid, start - 1)).toBeCloseTo(83 - 1 / 12, 5);
      expect(timeToEdge(grid, start)).toBe(83);
    });
  });
});
