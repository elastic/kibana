/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TraceSource } from '@kbn/trace-latency-map';
import type { APMClient } from '../../../../services/rest/create_call_apm_api';
import { createTracesLatencyMapLoader } from './traces_latency_map_loader';

const source: TraceSource = {
  timeRange: { from: '2026-01-01T10:00:00.000Z', to: '2026-01-01T10:15:00.000Z' },
};

const createLoader = (response: object) => {
  const callApmApi = jest.fn().mockResolvedValue(response);
  const loader = createTracesLatencyMapLoader({
    callApmApi: callApmApi as unknown as APMClient,
    environment: 'production',
    kuery: 'service.name: "frontend"',
  });
  return { callApmApi, loader };
};

describe('createTracesLatencyMapLoader', () => {
  const { signal } = new AbortController();

  it('loads the statistics of the range for the filters of the page', async () => {
    const { callApmApi, loader } = createLoader({
      min: 100,
      p90: 2_000,
      p95: 3_000,
      p99: 4_000,
      max: 5_000,
      count: 190,
    });

    const stats = await loader.loadStats(source, { signal });

    expect(callApmApi).toHaveBeenCalledWith('GET /internal/apm/traces/latency_map/stats', {
      signal,
      params: {
        query: {
          environment: 'production',
          kuery: 'service.name: "frontend"',
          start: source.timeRange.from,
          end: source.timeRange.to,
        },
      },
    });
    // Nanoseconds for the map, from the microseconds of APM.
    expect(stats).toEqual({
      min: 100_000,
      p90: 2_000_000,
      p95: 3_000_000,
      p99: 4_000_000,
      max: 5_000_000,
      spans: 190,
    });
  });

  it('loads the cells of the columns and the rows the map asks for', async () => {
    const { callApmApi, loader } = createLoader({
      cells: [
        { xi: 0, yi: 0, count: 10, failed: 0 },
        { xi: 5, yi: 2, count: 2, failed: 2 },
      ],
    });
    const timeGrid = { fromMs: Date.parse(source.timeRange.from), binMs: 60_000, bins: 15 };

    const cells = await loader.loadCells(
      source,
      { timeGrid, rowEdges: [100_000, 1_000_000, 4_000_000] },
      { signal }
    );

    expect(callApmApi).toHaveBeenCalledWith('POST /internal/apm/traces/latency_map/cells', {
      signal,
      params: {
        body: {
          environment: 'production',
          kuery: 'service.name: "frontend"',
          start: source.timeRange.from,
          end: source.timeRange.to,
          ...timeGrid,
          // Microseconds for APM, from the nanoseconds of the map.
          rowEdges: [100, 1_000, 4_000],
        },
      },
    });
    expect(cells).toEqual([
      { xi: 0, yi: 0, spans: 10, failed: 0 },
      { xi: 5, yi: 2, spans: 2, failed: 2 },
    ]);
  });

  it('narrows both requests to the transactions of a service', async () => {
    const callApmApi = jest
      .fn()
      .mockResolvedValueOnce({ min: 0, p90: 0, p95: 0, p99: 0, max: 0, count: 0 })
      .mockResolvedValueOnce({ cells: [] });
    const loader = createTracesLatencyMapLoader({
      callApmApi: callApmApi as unknown as APMClient,
      environment: 'production',
      kuery: '',
      serviceName: 'frontend',
      transactionType: 'request',
    });
    const timeGrid = { fromMs: Date.parse(source.timeRange.from), binMs: 60_000, bins: 15 };

    await loader.loadStats(source, { signal });
    await loader.loadCells(source, { timeGrid, rowEdges: [100_000] }, { signal });

    const service = { serviceName: 'frontend', transactionType: 'request' };
    expect(callApmApi.mock.calls[0][1].params.query).toMatchObject(service);
    expect(callApmApi.mock.calls[1][1].params.body).toMatchObject(service);
  });

  it('leaves the transaction type out while the flyout has none', async () => {
    const callApmApi = jest
      .fn()
      .mockResolvedValue({ min: 0, p90: 0, p95: 0, p99: 0, max: 0, count: 0 });
    const loader = createTracesLatencyMapLoader({
      callApmApi: callApmApi as unknown as APMClient,
      environment: 'production',
      kuery: '',
      serviceName: 'frontend',
      transactionType: '',
    });

    await loader.loadStats(source, { signal });

    expect(callApmApi.mock.calls[0][1].params.query).toMatchObject({ serviceName: 'frontend' });
    expect(callApmApi.mock.calls[0][1].params.query).not.toHaveProperty('transactionType');
  });

  it('leaves a failed request to the map, which shows it', async () => {
    const callApmApi = jest.fn().mockRejectedValue(new Error('Bad Gateway'));
    const loader = createTracesLatencyMapLoader({
      callApmApi: callApmApi as unknown as APMClient,
      environment: 'ENVIRONMENT_ALL',
      kuery: '',
    });

    await expect(loader.loadStats(source, { signal })).rejects.toThrow('Bad Gateway');
  });
});
