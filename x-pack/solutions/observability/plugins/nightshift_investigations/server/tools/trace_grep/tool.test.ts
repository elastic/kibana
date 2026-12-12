/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import { createTraceGrepTool } from './tool';

const hit = (traceId: string, matched: string[]) => ({
  _source: { trace_id: traceId },
  matched_queries: matched,
});

const runTool = async (input: { terms: string[]; max_traces?: number }) => {
  const search = jest.fn().mockResolvedValue({
    hits: {
      hits: [
        hit('a'.repeat(32), ['t0']),
        hit('b'.repeat(32), ['t0', 't1']),
        hit('b'.repeat(32), ['t1']),
        hit('c'.repeat(32), ['t0']),
        hit('c'.repeat(32), ['t0']),
        hit('c'.repeat(32), ['t0']),
      ],
    },
  });
  const tool = createTraceGrepTool();
  const result = await tool.handler({ max_traces: undefined, ...input }, {
    esClient: { asCurrentUser: { search } },
  } as never);
  return { search, result: 'results' in result ? result.results[0] : undefined };
};

describe('nightshift_trace_grep', () => {
  it('ranks traces by distinct terms matched, then by matching spans', async () => {
    const { result } = await runTool({ terms: ['checkout-service', 'timeout'] });
    expect(result?.type).toBe(ToolResultType.other);
    const { traces, total_matching_traces: total } = result?.data as {
      traces: Array<{ trace_id: string; matched_terms: string[]; matching_spans: number }>;
      total_matching_traces: number;
    };
    expect(total).toBe(3);
    expect(traces.map(({ trace_id: id, matched_terms: terms }) => [id[0], terms])).toEqual([
      ['b', ['checkout-service', 'timeout']],
      ['c', ['checkout-service']],
      ['a', ['checkout-service']],
    ]);
  });

  it('asks Elasticsearch for case-insensitive substring matches with wildcards escaped', async () => {
    const { search } = await runTool({ terms: ['a*b?c'] });
    const [{ query }] = search.mock.calls[0];
    expect(query.bool.should).toEqual([
      { wildcard: { text: { value: '*a\\*b\\?c*', case_insensitive: true, _name: 't0' } } },
    ]);
  });

  it('honours max_traces', async () => {
    const { result } = await runTool({ terms: ['checkout-service', 'timeout'], max_traces: 1 });
    expect((result?.data as { returned: number }).returned).toBe(1);
  });
});
