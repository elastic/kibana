/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { LatencyMapCellCounts, LatencyMapLoader } from '../../types';
import { STATS, createRandom } from './fake_run_esql';
import type { Pattern } from './fake_run_esql';

/**
 * A loader that answers from a pattern, as a host reading pre-aggregated metrics would from
 * its own API: the statistics, then the counts of the columns and rows it is asked for.
 */
export const createFakeLoader = ({
  pattern,
  spans = 5000,
  delayMs = 400,
  fail = false,
}: {
  pattern: Pattern;
  /** Spans in the range the statistics report. A loader's data is never sampled. */
  spans?: number;
  delayMs?: number;
  fail?: boolean;
}): LatencyMapLoader => {
  const wait = async () => {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (fail) throw new Error('search_phase_execution_exception: all shards failed');
  };
  return {
    loadStats: async () => {
      await wait();
      return { ...STATS, spans };
    },
    loadCells: async (source, { timeGrid: { bins }, rowEdges }) => {
      await wait();
      const random = createRandom(7);
      const cells: LatencyMapCellCounts[] = [];
      for (let xi = 0; xi < bins; xi++) {
        for (let yi = 0; yi < rowEdges.length; yi++) {
          const cell = pattern(xi / bins, yi, random);
          // An aggregation returns no bucket for an empty cell, and neither does the fake.
          if (cell.spans > 0) {
            cells.push({ xi, yi, spans: cell.spans, failed: Math.min(cell.spans, cell.failed) });
          }
        }
      }
      return cells;
    },
  };
};
