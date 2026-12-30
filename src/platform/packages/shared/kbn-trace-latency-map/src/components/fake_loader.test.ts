/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { LATENCY_MAP_ROWS, getRowEdges } from '../query/duration_rows';
import { createFakeLoader } from './__fixtures__/fake_loader';
import { bimodal } from './__fixtures__/fake_run_esql';

const source = {
  timeRange: { from: '2026-10-26T10:00:00.000Z', to: '2026-10-26T11:00:00.000Z' },
};
const options = { signal: new AbortController().signal };
const load = (overrides: Partial<Parameters<typeof createFakeLoader>[0]> = {}) =>
  createFakeLoader({ pattern: bimodal, delayMs: 0, ...overrides });

describe('createFakeLoader', () => {
  it('reports the fixed statistics with the configured span count', async () => {
    const stats = await load({ spans: 123 }).loadStats(source, options);
    expect(stats.spans).toBe(123);
    expect(stats.min).toBeLessThan(stats.p99);
  });

  it('counts the columns and rows it is asked for, the same on every load', async () => {
    const loader = load();
    const stats = await loader.loadStats(source, options);
    const request = {
      timeGrid: { fromMs: Date.parse(source.timeRange.from), binMs: 60_000, bins: 60 },
      rowEdges: getRowEdges(stats),
    };
    const cells = await loader.loadCells(source, request, options);
    expect(cells.length).toBeGreaterThan(0);
    for (const { xi, yi, spans, failed } of cells) {
      expect(xi).toBeLessThan(60);
      expect(yi).toBeLessThan(LATENCY_MAP_ROWS);
      // An empty cell is no cell, and a cell never fails more than it has spans.
      expect(spans).toBeGreaterThan(0);
      expect(failed).toBeLessThanOrEqual(spans);
    }
    expect(await loader.loadCells(source, request, options)).toEqual(cells);
  });

  it('fails when asked to', async () => {
    await expect(load({ fail: true }).loadStats(source, options)).rejects.toThrow(
      'all shards failed'
    );
  });
});
