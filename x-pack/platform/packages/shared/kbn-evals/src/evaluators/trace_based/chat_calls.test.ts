/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client as EsClient } from '@elastic/elasticsearch';
import type { ToolingLog } from '@kbn/tooling-log';
import { createChatCallsEvaluator } from './chat_calls';

const LAST_TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
const FIRST_TRACE_ID = 'b7ad6b7169203331b7ad6b7169203331';

describe('createChatCallsEvaluator', () => {
  let mockEsClient: jest.Mocked<EsClient>;
  let mockLog: jest.Mocked<ToolingLog>;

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

  it('counts across every requested trace and waits for them to index', async () => {
    const query = mockEsClient.esql.query as jest.Mock;
    query.mockImplementation(async ({ query: esql }: { query: string }) => {
      if (esql.includes('COUNT_DISTINCT(trace.id)')) {
        return { columns: [{ name: 'indexed', type: 'long' }], values: [[2]] };
      }
      return { columns: [{ name: 'chat_calls', type: 'long' }], values: [[3]] };
    });

    const result = await createChatCallsEvaluator({
      traceEsClient: mockEsClient,
      log: mockLog,
    }).evaluate({
      input: {},
      output: { traceId: LAST_TRACE_ID, traceIds: [FIRST_TRACE_ID, LAST_TRACE_ID] },
      expected: {},
      metadata: {},
    });

    expect(result.score).toBe(3);
    const queries = query.mock.calls.map(([{ query: esql }]: [{ query: string }]) => esql);
    expect(queries.some((esql) => esql.includes('COUNT_DISTINCT(trace.id)'))).toBe(true);
    expect(
      queries.some((esql) => esql.includes(`trace.id IN ("${FIRST_TRACE_ID}", "${LAST_TRACE_ID}")`))
    ).toBe(true);
  });
});
