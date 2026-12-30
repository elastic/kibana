/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { createWorkflowExecutionsSpendSource } from './workflow_executions_source';

const sum = (value: number | null) => ({ value });

const FROM = new Date('2026-10-01T00:00:00.000Z');
const TO = new Date('2026-11-01T00:00:00.000Z');

const query = {
  spaceId: 'default',
  from: FROM,
  to: TO,
  aiIndices: [
    { id: 'tickets', automations: [{ workflowId: 'wf-tickets' }] },
    { id: 'docs', automations: [{ workflowId: 'wf-docs-a' }, { workflowId: 'wf-docs-b' }] },
    { id: 'empty', automations: [] },
  ],
};

interface SearchRequest {
  index: string;
  ignore_unavailable: boolean;
  allow_partial_search_results: boolean;
  query: { bool: { filter: unknown[]; must_not: unknown[] } };
  aggs: Record<string, { filters?: { filters: Record<string, unknown> } }>;
}

const wholeResponse = (buckets: unknown[]) =>
  ({ aggregations: { whole: { by_workflow: { buckets } } } }) as never;

const emptySteps = { by_connector: { buckets: [] } };

describe('createWorkflowExecutionsSpendSource', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const source = createWorkflowExecutionsSpendSource({ getEsClient: () => esClient });
  const requests = () => esClient.search.mock.calls.map(([request]) => request as SearchRequest);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  /** Answers the plain index with the response and the data stream, which holds nothing, with none. */
  const mockPlainIndex = (response: unknown) =>
    esClient.search.mockImplementation((async (request: { index: string }) =>
      request.index === '.workflows-executions' ? response : { aggregations: undefined }) as never);

  it('queries the executions of attached workflows in the space and period', async () => {
    mockPlainIndex(wholeResponse([]));

    await source.getUsage(query);

    const [request] = requests();
    expect(requests().map(({ index }) => index)).toEqual([
      '.workflows-executions',
      '.workflows-executions-data-stream',
    ]);
    expect(request.ignore_unavailable).toBe(true);
    expect(request.allow_partial_search_results).toBe(false);
    expect(request.query.bool.filter).toEqual([
      { term: { spaceId: 'default' } },
      { terms: { workflowId: ['wf-tickets', 'wf-docs-a', 'wf-docs-b'] } },
      {
        range: {
          createdAt: { gte: '2026-10-01T00:00:00.000Z', lt: '2026-11-01T00:00:00.000Z' },
        },
      },
    ]);
    expect(request.query.bool.must_not).toEqual([{ term: { isTestRun: true } }]);
  });

  it('searches the whole-window workflows in chunks below the bucket cap, so none is dropped', async () => {
    const workflowIds = Array.from({ length: 10_001 }, (_, index) => `wf-${index}`);
    const bucket = (key: string) => ({
      key,
      input: sum(10),
      output: sum(5),
      cached: sum(0),
      steps: emptySteps,
    });
    const responses = [wholeResponse([bucket('wf-0')]), wholeResponse([bucket('wf-10000')])];
    esClient.search.mockImplementation((async (request: SearchRequest) =>
      request.index === '.workflows-executions'
        ? responses.shift()
        : { aggregations: undefined }) as never);

    const usage = await source.getUsage({
      ...query,
      aiIndices: [
        { id: 'tickets', automations: workflowIds.map((workflowId) => ({ workflowId })) },
      ],
    });

    const sent = requests().map(
      ({ query: { bool } }) =>
        (bool.filter[1] as { terms: { workflowId: string[] } }).terms.workflowId.length
    );
    expect(sent).toEqual([10_000, 10_000, 1, 1]);
    expect(usage.map(({ workflowId }) => workflowId).sort()).toEqual(['wf-0', 'wf-10000']);
  });

  it('reads the plain index and the data stream for the partial-period searches too', async () => {
    mockPlainIndex({ aggregations: { partial: { buckets: {} } } });

    await source.getUsage({
      ...query,
      aiIndices: [
        {
          id: 'tickets',
          automations: [{ workflowId: 'wf-tickets', attachedAt: new Date('2026-10-10T00:00:00Z') }],
        },
      ],
    });

    expect(requests().map(({ index }) => index)).toEqual([
      '.workflows-executions',
      '.workflows-executions-data-stream',
    ]);
  });

  it('attributes per-connector step usage to the owning AI index and workflow', async () => {
    mockPlainIndex(
      wholeResponse([
        {
          key: 'wf-docs-b',
          input: sum(1500),
          output: sum(300),
          cached: sum(100),
          steps: {
            by_connector: {
              buckets: [
                {
                  key: '.anthropic-claude-4.5-haiku-chat_completion',
                  input: sum(1000),
                  output: sum(200),
                  cached: sum(100),
                },
                { key: '__unknown__', input: sum(500), output: sum(100), cached: sum(null) },
              ],
            },
          },
        },
      ])
    );

    await expect(source.getUsage(query)).resolves.toEqual([
      {
        aiIndexId: 'docs',
        workflowId: 'wf-docs-b',
        connectorId: '.anthropic-claude-4.5-haiku-chat_completion',
        inputTokens: 1000,
        outputTokens: 200,
        cachedTokens: 100,
      },
      {
        aiIndexId: 'docs',
        workflowId: 'wf-docs-b',
        inputTokens: 500,
        outputTokens: 100,
        cachedTokens: 0,
      },
    ]);
  });

  it('keeps execution usage that no step itemized as unpriced', async () => {
    mockPlainIndex(
      wholeResponse([
        {
          key: 'wf-tickets',
          input: sum(800),
          output: sum(80),
          cached: sum(0),
          steps: emptySteps,
        },
      ])
    );

    await expect(source.getUsage(query)).resolves.toEqual([
      {
        aiIndexId: 'tickets',
        workflowId: 'wf-tickets',
        inputTokens: 800,
        outputTokens: 80,
        cachedTokens: 0,
      },
    ]);
  });

  it('counts a workflow shared by two AI indices on each, with one query', async () => {
    mockPlainIndex(
      wholeResponse([
        { key: 'wf-shared', input: sum(10), output: sum(5), cached: sum(0), steps: emptySteps },
      ])
    );

    const records = await source.getUsage({
      ...query,
      aiIndices: [
        { id: 'a', automations: [{ workflowId: 'wf-shared' }] },
        { id: 'b', automations: [{ workflowId: 'wf-shared' }] },
      ],
    });

    expect(esClient.search).toHaveBeenCalledTimes(2);
    expect(records.map(({ aiIndexId, inputTokens }) => [aiIndexId, inputTokens])).toEqual([
      ['a', 10],
      ['b', 10],
    ]);
    expect(records.map(({ countsTowardSpace }) => countsTowardSpace)).toEqual([undefined, false]);
  });

  it('counts a legacy automation without a start or an end for the whole window', async () => {
    mockPlainIndex(wholeResponse([]));

    await source.getUsage({
      ...query,
      aiIndices: [{ id: 'tickets', automations: [{ workflowId: 'legacy' }] }],
    });

    const [request] = requests();
    expect(Object.keys(request.aggs)).toEqual(['whole']);
  });

  describe('partial attachment periods', () => {
    const bucket = (input: number) => ({
      doc_count: 1,
      input: sum(input),
      output: sum(0),
      cached: sum(0),
      steps: emptySteps,
    });

    it('bounds the runs of a workflow removed mid-window to the time it was attached', async () => {
      mockPlainIndex({
        aggregations: { partial: { buckets: { p0: bucket(40) } } },
      } as never);

      const records = await source.getUsage({
        ...query,
        aiIndices: [
          {
            id: 'tickets',
            automations: [
              { workflowId: 'wf-gone', removedAt: new Date('2026-10-10T00:00:00.000Z') },
            ],
          },
        ],
      });

      expect(esClient.search).toHaveBeenCalledTimes(2);
      const [request] = requests();
      expect(request.aggs.partial.filters?.filters).toEqual({
        p0: {
          bool: {
            filter: [
              { term: { workflowId: 'wf-gone' } },
              {
                range: {
                  createdAt: {
                    gte: '2026-10-01T00:00:00.000Z',
                    lt: '2026-10-10T00:00:00.000Z',
                  },
                },
              },
            ],
          },
        },
      });
      expect(records).toEqual([
        {
          aiIndexId: 'tickets',
          workflowId: 'wf-gone',
          inputTokens: 40,
          outputTokens: 0,
          cachedTokens: 0,
        },
      ]);
    });

    it('keeps the periods of a re-attached workflow apart', async () => {
      mockPlainIndex({
        aggregations: { partial: { buckets: { p0: bucket(1), p1: bucket(2) } } },
      } as never);

      const records = await source.getUsage({
        ...query,
        aiIndices: [
          {
            id: 'tickets',
            automations: [
              { workflowId: 'wf', removedAt: new Date('2026-10-05T00:00:00.000Z') },
              { workflowId: 'wf', attachedAt: new Date('2026-10-20T00:00:00.000Z') },
            ],
          },
        ],
      });

      const [request] = requests();
      expect(Object.keys(request.aggs.partial.filters?.filters ?? {})).toEqual(['p0', 'p1']);
      // Both periods are queried apart and their usage is summed into one record.
      expect(records.map(({ inputTokens }) => inputTokens)).toEqual([3]);
    });

    it('clips periods to the window and drops those outside it', async () => {
      mockPlainIndex(wholeResponse([]));

      await source.getUsage({
        ...query,
        aiIndices: [
          {
            id: 'tickets',
            automations: [
              // Closed before the window.
              { workflowId: 'old', removedAt: new Date('2026-09-15T00:00:00.000Z') },
              // Attached before the window and still attached: the whole window.
              { workflowId: 'long', attachedAt: new Date('2026-08-01T00:00:00.000Z') },
            ],
          },
        ],
      });

      const [request] = requests();
      expect(Object.keys(request.aggs)).toEqual(['whole']);
      expect(request.query.bool.filter[1]).toEqual({ terms: { workflowId: ['long'] } });
    });

    it('shares a bucket between AI indices attached over the same period', async () => {
      mockPlainIndex({
        aggregations: { partial: { buckets: { p0: bucket(7) } } },
      } as never);
      const attachedAt = new Date('2026-10-05T00:00:00.000Z');

      const records = await source.getUsage({
        ...query,
        aiIndices: [
          { id: 'a', automations: [{ workflowId: 'wf', attachedAt }] },
          { id: 'b', automations: [{ workflowId: 'wf', attachedAt }] },
        ],
      });

      expect(records.map(({ aiIndexId }) => aiIndexId)).toEqual(['a', 'b']);
    });

    it('cuts overlapping periods of one workflow across AI indices into slices queried once', async () => {
      mockPlainIndex({
        aggregations: { partial: { buckets: { p0: bucket(1), p1: bucket(2), p2: bucket(4) } } },
      } as never);

      const records = await source.getUsage({
        ...query,
        aiIndices: [
          { id: 'a', automations: [{ workflowId: 'wf' }] },
          {
            id: 'b',
            automations: [
              {
                workflowId: 'wf',
                attachedAt: new Date('2026-10-10T00:00:00.000Z'),
                removedAt: new Date('2026-10-20T00:00:00.000Z'),
              },
            ],
          },
        ],
      });

      const [request] = requests();
      expect(Object.keys(request.aggs.partial.filters?.filters ?? {})).toEqual(['p0', 'p1', 'p2']);
      expect(
        records.map(({ aiIndexId, inputTokens, countsTowardSpace }) => [
          aiIndexId,
          inputTokens,
          countsTowardSpace,
        ])
      ).toEqual([
        // The slices of each AI index are summed into one record.
        ['a', 7, undefined],
        ['b', 2, false],
      ]);
    });

    it('keeps one record per AI index, workflow and connector however many slices there are', async () => {
      const buckets: Record<string, unknown> = {};
      for (let i = 0; i < 20; i++) {
        buckets[`p${i}`] = bucket(1);
      }
      mockPlainIndex({ aggregations: { partial: { buckets } } } as never);

      // Twenty AI indices attached one day apart to the same workflow: 20 slices.
      const records = await source.getUsage({
        ...query,
        aiIndices: Array.from({ length: 20 }, (_, i) => ({
          id: `ai-${i}`,
          automations: [{ workflowId: 'wf', attachedAt: new Date(Date.UTC(2026, 9, 2 + i)) }],
        })),
      });

      expect(records).toHaveLength(20);
      // Index i is attached for slices i..19, so it sums 20 - i slices of 1 token.
      expect(records.map(({ inputTokens }) => inputTokens)).toEqual(
        Array.from({ length: 20 }, (_, i) => 20 - i)
      );
    });

    it('caps the cached tokens of each slice at its input before summing', async () => {
      const slice = (input: number, cached: number) => ({
        doc_count: 1,
        input: sum(input),
        output: sum(0),
        cached: sum(cached),
        steps: emptySteps,
      });
      mockPlainIndex({
        aggregations: { partial: { buckets: { p0: slice(100, 500), p1: slice(1000, 0) } } },
      } as never);

      const records = await source.getUsage({
        ...query,
        aiIndices: [
          {
            id: 'tickets',
            automations: [
              { workflowId: 'wf', removedAt: new Date('2026-10-05T00:00:00.000Z') },
              { workflowId: 'wf', attachedAt: new Date('2026-10-20T00:00:00.000Z') },
            ],
          },
        ],
      });

      // Summing the raw cached tokens would give 500 of 1100 input.
      expect(records).toEqual([expect.objectContaining({ inputTokens: 1100, cachedTokens: 100 })]);
    });

    it('stops scheduling searches once one fails', async () => {
      esClient.search.mockRejectedValue(new Error('boom'));

      await expect(
        source.getUsage({
          ...query,
          aiIndices: [
            {
              id: 'tickets',
              automations: Array.from({ length: 1200 }, (_, i) => ({
                workflowId: `wf-${i}`,
                attachedAt: new Date('2026-10-05T00:00:00.000Z'),
              })),
            },
          ],
        })
      ).rejects.toThrow('boom');

      // Six batches, four searches at a time.
      expect(esClient.search).toHaveBeenCalledTimes(4);
    });

    it('splits many partial periods across searches', async () => {
      mockPlainIndex({ aggregations: { partial: { buckets: {} } } } as never);

      await source.getUsage({
        ...query,
        aiIndices: [
          {
            id: 'tickets',
            automations: Array.from({ length: 450 }, (_, i) => ({
              workflowId: `wf-${i}`,
              attachedAt: new Date('2026-10-05T00:00:00.000Z'),
            })),
          },
        ],
      });

      expect(esClient.search).toHaveBeenCalledTimes(6);
    });
  });

  it('sums the data stream steps per connector, from the document source, and adds them to the plain index', async () => {
    esClient.search.mockImplementation((async (request: SearchRequest) =>
      request.index === '.workflows-executions'
        ? wholeResponse([
            {
              key: 'wf-tickets',
              input: sum(100),
              output: sum(10),
              cached: sum(0),
              steps: {
                by_connector: {
                  buckets: [{ key: 'haiku', input: sum(100), output: sum(10), cached: sum(0) }],
                },
              },
            },
          ])
        : wholeResponse([
            {
              key: 'wf-tickets',
              input: sum(210),
              output: sum(23),
              cached: sum(5),
              steps: {
                by_connector: {
                  value: { haiku: [10, 1, 0], sonnet: [200, 20, 5], __unknown__: [0, 2, 0] },
                },
              },
            },
          ])) as never);

    const usage = await source.getUsage({
      ...query,
      aiIndices: [{ id: 'tickets', automations: [{ workflowId: 'wf-tickets' }] }],
    });

    expect(usage).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ connectorId: 'haiku', inputTokens: 110, outputTokens: 11 }),
        expect.objectContaining({ connectorId: 'sonnet', inputTokens: 200, cachedTokens: 5 }),
        expect.objectContaining({ outputTokens: 2 }),
      ])
    );
    expect(usage.find(({ connectorId }) => connectorId === undefined)).not.toHaveProperty(
      'connectorId'
    );
    expect(usage.reduce((total, { inputTokens }) => total + inputTokens, 0)).toBe(310);
  });

  it('aggregates step usage nested on the plain index and as an object on the data stream', async () => {
    mockPlainIndex(wholeResponse([]));

    await source.getUsage(query);

    const [plain, stream] = esClient.search.mock.calls.map(
      ([request]) =>
        (
          request as unknown as {
            aggs: { whole: { aggs: { by_workflow: { aggs: { steps: object } } } } };
          }
        ).aggs.whole.aggs.by_workflow.aggs.steps
    );
    expect(plain).toHaveProperty('nested.path', 'stepUsage');
    expect(stream).toHaveProperty('aggs.by_connector.scripted_metric');
    expect(stream).toHaveProperty('filter.bool.should');
    expect(stream).not.toHaveProperty('nested');
  });

  it('keeps the usage of one target when the other does not exist', async () => {
    const notFound = new errors.ResponseError({
      statusCode: 404,
      body: {},
      headers: {},
      warnings: [],
      meta: {} as never,
    });
    esClient.search.mockImplementation((async (request: SearchRequest) => {
      if (request.index !== '.workflows-executions') {
        throw notFound;
      }
      return wholeResponse([
        { key: 'wf-tickets', input: sum(7), output: sum(1), cached: sum(0), steps: emptySteps },
      ]);
    }) as never);

    const usage = await source.getUsage({
      ...query,
      aiIndices: [{ id: 'tickets', automations: [{ workflowId: 'wf-tickets' }] }],
    });

    expect(usage).toEqual([expect.objectContaining({ inputTokens: 7 })]);
  });

  describe('when the data stream search fails', () => {
    const plainBucket = {
      key: 'wf-tickets',
      input: sum(7),
      output: sum(1),
      cached: sum(0),
      steps: emptySteps,
    };
    const tickets = {
      ...query,
      aiIndices: [{ id: 'tickets', automations: [{ workflowId: 'wf-tickets' }] }],
    };
    const stepsOf = (request: SearchRequest) =>
      (request as unknown as { aggs: { whole: { aggs: { by_workflow: { aggs: object } } } } }).aggs
        .whole.aggs.by_workflow.aggs;

    it('retries it without the step usage, counting its totals as unpriced, and keeps the plain index', async () => {
      const logger = loggingSystemMock.createLogger();
      const logged = createWorkflowExecutionsSpendSource({
        getEsClient: () => esClient,
        logger,
      });
      esClient.search.mockImplementation((async (request: SearchRequest) => {
        if (request.index === '.workflows-executions') {
          return wholeResponse([plainBucket]);
        }
        if ('steps' in stepsOf(request)) {
          throw new Error('scripts are disabled');
        }
        return wholeResponse([
          { key: 'wf-tickets', input: sum(30), output: sum(3), cached: sum(0) },
        ]);
      }) as never);

      const usage = await logged.getUsage(tickets);

      expect(usage).toEqual([expect.objectContaining({ inputTokens: 37, outputTokens: 4 })]);
      expect(usage[0]).not.toHaveProperty('connectorId');
      expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    it('fails the request, with a warning, when the retry fails too, and leaves the plain index search alone', async () => {
      const logger = loggingSystemMock.createLogger();
      const logged = createWorkflowExecutionsSpendSource({
        getEsClient: () => esClient,
        logger,
      });
      esClient.search.mockImplementation((async (request: SearchRequest) => {
        if (request.index === '.workflows-executions') {
          return wholeResponse([plainBucket]);
        }
        throw new Error('boom');
      }) as never);

      await expect(logged.getUsage(tickets)).rejects.toThrow('boom');

      expect(logger.warn).toHaveBeenCalledTimes(2);
    });

    it('fails the request without a logger as well', async () => {
      esClient.search.mockImplementation((async (request: SearchRequest) => {
        if (request.index === '.workflows-executions') {
          return wholeResponse([plainBucket]);
        }
        throw new Error('boom');
      }) as never);

      await expect(source.getUsage(tickets)).rejects.toThrow('boom');
    });

    it('still counts every chunk of concurrent searches as unpriced when the script is refused for all', async () => {
      const bucket = (key: string) => ({ key, input: sum(10), output: sum(1), cached: sum(0) });
      esClient.search.mockImplementation((async (request: SearchRequest) => {
        const aggs = (request as unknown as { aggs: Record<string, { aggs?: object }> }).aggs;
        const isPartial = 'partial' in aggs;
        if (request.index === '.workflows-executions') {
          return isPartial ? { aggregations: { partial: { buckets: {} } } } : wholeResponse([]);
        }
        // Gives the searches time to be in flight together before any of them fails.
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (JSON.stringify(aggs).includes('scripted_metric')) {
          throw new Error('scripts are disabled');
        }
        if (isPartial) {
          const filters = Object.keys(
            (aggs.partial as unknown as { filters: { filters: object } }).filters.filters
          );
          return {
            aggregations: {
              partial: {
                buckets: Object.fromEntries(
                  filters.map((name) => [name, { input: sum(10), output: sum(1), cached: sum(0) }])
                ),
              },
            },
          };
        }
        return wholeResponse([bucket('wf-whole')]);
      }) as never);
      const attachedAt = new Date('2026-10-10T00:00:00Z');
      const partialWorkflows = Array.from({ length: 250 }, (_, index) => ({
        workflowId: `wf-partial-${index}`,
        attachedAt,
      }));

      const usage = await source.getUsage({
        ...query,
        aiIndices: [
          { id: 'tickets', automations: [{ workflowId: 'wf-whole' }, ...partialWorkflows] },
        ],
      });

      expect(usage).toHaveLength(251);
      expect(
        usage.every(({ inputTokens, connectorId }) => inputTokens === 10 && !connectorId)
      ).toBe(true);
    });
  });

  it('skips the query when no AI index has automations', async () => {
    await expect(
      source.getUsage({ ...query, aiIndices: [{ id: 'empty', automations: [] }] })
    ).resolves.toEqual([]);
    expect(esClient.search).not.toHaveBeenCalled();
  });

  it('fails instead of reporting usage from a timed out search', async () => {
    mockPlainIndex({
      timed_out: true,
      aggregations: { whole: { by_workflow: { buckets: [] } } },
    } as never);

    await expect(source.getUsage(query)).rejects.toThrow('timed out');
  });

  it('reports no usage before the executions index exists', async () => {
    esClient.search.mockRejectedValue(
      new errors.ResponseError({
        statusCode: 404,
        body: {},
        headers: {},
        warnings: [],
        meta: {} as never,
      })
    );

    await expect(source.getUsage(query)).resolves.toEqual([]);
  });
});
