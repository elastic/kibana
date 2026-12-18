/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';
import { getEisModelPrices, type EisModelPrices } from '@kbn/eis-model-pricing';
import { loadProcessPrices } from './cost';

jest.mock('@kbn/eis-model-pricing', () => ({
  ...jest.requireActual('@kbn/eis-model-pricing'),
  getEisModelPrices: jest.fn(),
}));

describe('loadProcessPrices', () => {
  it('reads the price catalog once per process and warns when it falls back to the snapshot', async () => {
    const snapshot: EisModelPrices = {
      source: 'snapshot',
      prices: {},
      version: 'abc',
      snapshotDate: '2026-12-15',
      error: 'network down',
    };
    (getEisModelPrices as jest.Mock).mockResolvedValue(snapshot);
    const log = { debug: jest.fn(), info: jest.fn(), warning: jest.fn() } as unknown as ToolingLog;

    const [first, second] = await Promise.all([loadProcessPrices(log), loadProcessPrices(log)]);
    const third = await loadProcessPrices(log);

    expect(first).toBe(snapshot);
    expect(second).toBe(snapshot);
    expect(third).toBe(snapshot);
    expect(getEisModelPrices).toHaveBeenCalledTimes(1);
    expect(log.warning).toHaveBeenCalledWith(
      expect.stringContaining('pricing with the 2026-12-15 snapshot')
    );
  });
});
