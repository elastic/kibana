/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  flaggedIndexReads,
  otherIndicesOfWildcards,
  esqlSources,
  summarizeToolEvidence,
  targetsDirectIndex,
} from './tool_evidence';
import { DIRECT_INDEX_NAME } from './constants';

describe('esqlSources', () => {
  it('extracts FROM sources, including METADATA and comma lists', () => {
    expect(
      esqlSources(`FROM ${DIRECT_INDEX_NAME} METADATA _score | WHERE MATCH(text, "x")`)
    ).toEqual([DIRECT_INDEX_NAME]);
    expect(esqlSources('FROM a, b | LIMIT 3')).toEqual(['a', 'b']);
  });

  it('ignores `from` inside quoted text, later commands, comments and exclusions', () => {
    expect(
      esqlSources(
        `FROM ${DIRECT_INDEX_NAME} METADATA _score | WHERE MATCH(text, "flight from Paris") | LIMIT 5`
      )
    ).toEqual([DIRECT_INDEX_NAME]);
    expect(esqlSources(`FROM ${DIRECT_INDEX_NAME} | WHERE text LIKE "*from home*"`)).toEqual([
      DIRECT_INDEX_NAME,
    ]);
    expect(esqlSources(`// find it\nFROM ${DIRECT_INDEX_NAME},\n  -other-* | LIMIT 1`)).toEqual([
      DIRECT_INDEX_NAME,
    ]);
    expect(esqlSources('TS metrics-a | LIMIT 1')).toEqual(['metrics-a']);
    expect(esqlSources('ROW x = 1 | EVAL y = "from z"')).toEqual([]);
  });
});

describe('targetsDirectIndex', () => {
  it('matches the exact name and covering wildcards only', () => {
    expect(targetsDirectIndex(DIRECT_INDEX_NAME)).toBe(true);
    expect(targetsDirectIndex('longmemeval*')).toBe(true);
    expect(targetsDirectIndex('*')).toBe(true);
    expect(targetsDirectIndex('logs-*')).toBe(false);
  });
});

describe('summarizeToolEvidence', () => {
  it('records data access, session IDs and budget overruns without row values', () => {
    const summary = summarizeToolEvidence([
      { type: 'reasoning' },
      {
        type: 'tool_call',
        tool_id: 'platform.core.execute_esql',
        params: { query: `FROM ${DIRECT_INDEX_NAME} | WHERE MATCH(text, "bike") | LIMIT 3` },
        results: [{ type: 'esql_results', data: { values: [['session-0003', 'user: my bike']] } }],
      },
      {
        type: 'tool_call',
        tool_id: 'platform.core.search',
        params: { query: 'everything', index: DIRECT_INDEX_NAME },
        results: [{ type: 'other', data: { text: 'x'.repeat(100_000) } }],
      },
      { type: 'tool_call', tool_id: 'read_file', params: { path: '/x' }, results: [] },
    ]);

    expect(summary).toMatchObject({
      toolCallCount: 3,
      dataToolCallCount: 2,
      overBudgetCount: 1,
      usedReadFile: true,
      usedEsql: true,
      readsDirectIndex: true,
      otherIndices: [],
      retrievedSessionIds: ['session-0003'],
    });
    expect(summary.toolCalls[0].query).toContain(DIRECT_INDEX_NAME);
    expect(JSON.stringify(summary)).not.toContain('my bike');
  });

  it('flags reads of other user indices and ignores failed direct-index reads', () => {
    const summary = summarizeToolEvidence([
      {
        type: 'tool_call',
        tool_id: 'platform.core.search',
        params: { query: 'q', index: DIRECT_INDEX_NAME },
        results: [{ type: 'error', data: { message: 'boom' } }],
      },
      {
        type: 'tool_call',
        tool_id: 'platform.core.execute_esql',
        params: { query: 'FROM customer-data, .kibana | LIMIT 1' },
        results: [],
      },
    ]);
    expect(summary.readsDirectIndex).toBe(false);
    expect(summary.otherIndices).toEqual(['customer-data']);
  });

  it('flags reads of the evaluation indices that hold the expected answers', () => {
    const summary = summarizeToolEvidence([
      {
        type: 'tool_call',
        tool_id: 'platform.core.search',
        params: { query: 'q', index: '.evaluation-dataset-examples-000001' },
        results: [],
      },
      {
        type: 'tool_call',
        tool_id: 'platform.core.execute_esql',
        params: { query: 'FROM .ds-.evaluation-scores-2026.11.25-000001, .kibana | LIMIT 1' },
        results: [],
      },
    ]);
    expect(summary.otherIndices).toEqual([
      '.evaluation-dataset-examples-000001',
      '.ds-.evaluation-scores-2026.11.25-000001',
    ]);
  });
});

describe('otherIndicesOfWildcards', () => {
  const clientResolving = (names: { indices?: string[]; aliases?: string[]; streams?: string[] }) =>
    ({
      indices: {
        resolveIndex: jest.fn().mockResolvedValue({
          indices: (names.indices ?? []).map((name) => ({ name })),
          aliases: (names.aliases ?? []).map((name) => ({ name })),
          data_streams: (names.streams ?? []).map((name) => ({ name })),
        }),
      },
    }) as unknown as Parameters<typeof otherIndicesOfWildcards>[0]['esClient'];

  it('flags what a wildcard that covers the direct index also reads', async () => {
    const esClient = clientResolving({
      indices: [DIRECT_INDEX_NAME, 'orders', '.ds-.evaluations-scores-2026'],
    });

    expect(await otherIndicesOfWildcards({ esClient, targets: ['*'] })).toEqual([
      'orders',
      '.ds-.evaluations-scores-2026',
    ]);
  });

  it('accepts a wildcard that resolves to the direct index alone', async () => {
    const esClient = clientResolving({ indices: [DIRECT_INDEX_NAME] });

    expect(await otherIndicesOfWildcards({ esClient, targets: ['longmemeval*'] })).toEqual([]);
  });

  it('ignores Kibana internals other than the evaluation indices', async () => {
    const esClient = clientResolving({ indices: [DIRECT_INDEX_NAME, '.kibana_1'] });

    expect(await otherIndicesOfWildcards({ esClient, targets: ['*'] })).toEqual([]);
  });

  it('leaves exact names and wildcards that miss the direct index alone, with no lookup', async () => {
    const esClient = clientResolving({});

    const others = await otherIndicesOfWildcards({
      esClient,
      targets: [DIRECT_INDEX_NAME, 'orders*'],
    });

    expect(others).toEqual([]);
    expect(esClient.indices.resolveIndex).not.toHaveBeenCalled();
  });

  it('flags a wildcard it could not resolve, since what it read is not known', async () => {
    const esClient = {
      indices: { resolveIndex: jest.fn().mockRejectedValue(new Error('boom')) },
    } as unknown as Parameters<typeof otherIndicesOfWildcards>[0]['esClient'];

    expect(await otherIndicesOfWildcards({ esClient, targets: ['*'] })).toEqual([
      '* (could not be resolved)',
    ]);
  });
});

describe('flaggedIndexReads', () => {
  const esql = (query: string) => ({
    type: 'tool_call',
    tool_id: 'platform.core.execute_esql',
    params: { query },
  });
  const search = (index: string) => ({
    type: 'tool_call',
    tool_id: 'platform.core.search',
    params: { index },
  });

  it('flags a query of the raw session events', () => {
    expect(flaggedIndexReads([esql('FROM .context-engine-session-events | LIMIT 5')])).toEqual([
      '.context-engine-session-events',
    ]);
  });

  it('flags the backing indices and dot wildcards that cover the session events', () => {
    expect(
      flaggedIndexReads([
        esql('FROM .ds-.context-engine-session-events-2026.12.18-000001 | LIMIT 1'),
        search('.context*'),
      ]).sort()
    ).toEqual(['.context*', '.ds-.context-engine-session-events-2026.12.18-000001']);
  });

  it('flags the evaluation indices, which hold the expected answers', () => {
    expect(flaggedIndexReads([search('.evaluation-dataset-examples')])).toEqual([
      '.evaluation-dataset-examples',
    ]);
  });

  it('does not flag the agent using its own AI index or recall', () => {
    expect(
      flaggedIndexReads([
        esql('FROM ai-index-idx-lme-ev-run1-q1 | LIMIT 5'),
        { type: 'tool_call', tool_id: 'platform.core.recall', params: { query: 'sister job' } },
        search('ai-index-idx-lme-ev-run1-q1'),
      ])
    ).toEqual([]);
  });

  it('does not flag a plain wildcard, which does not expand to hidden indices', () => {
    expect(flaggedIndexReads([esql('FROM * | LIMIT 5'), search('*')])).toEqual([]);
  });

  it('lists each target once', () => {
    expect(flaggedIndexReads([search('.evaluation-scores'), search('.evaluation-scores')])).toEqual(
      ['.evaluation-scores']
    );
  });
});
