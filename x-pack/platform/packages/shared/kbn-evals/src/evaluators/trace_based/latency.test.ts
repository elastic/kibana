/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client as EsClient } from '@elastic/elasticsearch';
import type { ToolingLog } from '@kbn/tooling-log';
import { createLatencyEvaluator } from './latency';

const LAST_TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
const FIRST_TRACE_ID = 'b7ad6b7169203331b7ad6b7169203331';

describe('createLatencyEvaluator', () => {
  let mockEsClient: jest.Mocked<EsClient>;
  let mockLog: jest.Mocked<ToolingLog>;

  const evaluate = (output: { traceId: string; traceIds?: string[] }) =>
    createLatencyEvaluator({ traceEsClient: mockEsClient, log: mockLog }).evaluate({
      input: {},
      output,
      expected: {},
      metadata: {},
    });

  const queryMock = () => mockEsClient.esql.query as jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    mockEsClient = { esql: { query: jest.fn() } } as any;
    mockLog = {
      error: jest.fn(),
      warning: jest.fn(),
      info: jest.fn(),
      debug: jest.fn(),
    } as any;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('keeps the single-STATS query for one trace', async () => {
    queryMock().mockResolvedValue({
      columns: [{ name: 'latency_seconds', type: 'double' }],
      values: [[1.5]],
    });

    const result = await evaluate({ traceId: LAST_TRACE_ID });

    expect(result.score).toBe(1.5);
    const query = queryMock().mock.calls[0][0].query as string;
    expect(query).toContain(`trace.id == "${LAST_TRACE_ID}"`);
    expect(query).toContain('STATS total_duration_ns = MAX(duration)');
    expect(query).not.toContain('BY trace.id');
    expect(queryMock()).toHaveBeenCalledTimes(1);
  });

  it('sums each trace max and waits until every trace is indexed', async () => {
    queryMock().mockImplementation(async ({ query }: { query: string }) => {
      if (query.includes('COUNT_DISTINCT(trace.id)')) {
        return { columns: [{ name: 'indexed', type: 'long' }], values: [[2]] };
      }
      return {
        columns: [{ name: 'latency_seconds', type: 'double' }],
        values: [[3.25]],
      };
    });

    const result = await evaluate({
      traceId: LAST_TRACE_ID,
      traceIds: [FIRST_TRACE_ID, LAST_TRACE_ID],
    });

    expect(result.score).toBe(3.25);
    const queries = queryMock().mock.calls.map(([{ query }]: [{ query: string }]) => query);
    expect(queries.some((query) => query.includes('COUNT_DISTINCT(trace.id)'))).toBe(true);
    const latencyQuery = queries.find((query) => query.includes('latency_seconds'));
    expect(latencyQuery).toContain(`trace.id IN ("${FIRST_TRACE_ID}", "${LAST_TRACE_ID}")`);
    expect(latencyQuery).toContain('STATS trace_duration_ns = MAX(duration) BY trace.id');
    expect(latencyQuery).toContain('STATS total_duration_ns = SUM(trace_duration_ns)');
  });
});
