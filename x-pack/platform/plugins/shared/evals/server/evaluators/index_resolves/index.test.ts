/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { indexResolvesEvaluator } from '.';
import type { EvidenceRound } from '../evidence/types';
import type { EvaluatorContext } from '../types';

const traceId = 'trace-1';
// Fails the test if a cluster check reaches for the trace reader instead of the caller client.
const traceReaderMock = new Proxy(
  {},
  {
    get: () => {
      throw new Error('trace reader must not be used for cluster checks');
    },
  }
) as unknown as ElasticsearchClient;
const log = { warn: jest.fn(), debug: jest.fn() } as unknown as EvaluatorContext['log'];

const round = (message: string): EvidenceRound => ({
  input: { message: 'query' },
  steps: [],
  response: { message },
});

const createEsClient = (resolveIndexImpl?: (p: { name: string }) => Promise<unknown>) => {
  const resolveIndexMock = jest.fn(resolveIndexImpl ?? (async () => ({ indices: [{}] })));
  return {
    esClient: {
      indices: { resolveIndex: resolveIndexMock },
    } as unknown as ElasticsearchClient,
    resolveIndexMock,
  };
};

describe('elastic-skill-index-resolves', () => {
  it('passes when no patterns are present', async () => {
    const { esClient } = createEsClient();
    await expect(
      indexResolvesEvaluator.evaluate({
        trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
        round: round('Nothing to see'),
        log,
      })
    ).resolves.toEqual({
      scores: [
        {
          name: 'elastic-skill-index-resolves',
          score: 1,
          label: 'pass',
          explanation: 'No index patterns to resolve',
        },
      ],
    });
  });

  it('is not applicable when patterns are present but no trace gives access to Elasticsearch', async () => {
    await expect(
      indexResolvesEvaluator.evaluate({
        round: round('Query FROM logs-endpoint.events.process-* returns rows'),
        log,
      })
    ).resolves.toEqual({
      scores: [],
      notApplicable: { reason: 'No requester-scoped Elasticsearch client available' },
    });
  });

  it('is not applicable, and makes no call, when the trace has no caller client', async () => {
    const { esClient, resolveIndexMock } = createEsClient();
    const result = await indexResolvesEvaluator.evaluate({
      round: round('Query FROM logs-endpoint.events.process-* returns rows'),
      trace: { traceId, esClient },
      log,
    });
    expect(result.notApplicable).toBeDefined();
    expect(resolveIndexMock).not.toHaveBeenCalled();
  });

  it('resolves FROM-clause patterns via resolveIndex', async () => {
    const { esClient, resolveIndexMock } = createEsClient();
    await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('Query FROM logs-endpoint.events.process-* returns rows'),
      log,
    });
    expect(resolveIndexMock).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'logs-endpoint.events.process-*' })
    );
  });

  it('resolves a FROM-clause pattern that has no recognisable index shape', async () => {
    const { esClient, resolveIndexMock } = createEsClient();
    await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('Run FROM my-index | LIMIT 5'),
      log,
    });
    expect(resolveIndexMock).toHaveBeenCalledWith(expect.objectContaining({ name: 'my-index' }));
  });

  it('fails when the only referenced pattern resolves to nothing', async () => {
    const { esClient } = createEsClient(async () => ({ indices: [] }));
    const result = await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('Query FROM logs-endpoint.events.process-* returns rows'),
      log,
    });
    expect(result.scores[0].score).toBe(0);
    // Single-pattern soft-fail threshold: 0 < 0.7 → fail
    expect(result.scores[0].label).toBe('fail');
    expect(result.scores[0].explanation).toContain('logs-endpoint.events.process-*');
  });

  it('warns when at least 70% of patterns resolve', async () => {
    const { esClient } = createEsClient(async ({ name }) => ({
      indices: name === 'missing-*' ? [] : [{}],
    }));
    const result = await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round(
        'FROM a-*, b-*, c-*, d-*, e-*, f-*, g-*, h-*, i-*, missing-*\n| LIMIT 1 on those'
      ),
      log,
    });
    expect(result.scores[0].score).toBeCloseTo(0.9);
    expect(result.scores[0].label).toBe('warn');
  });

  it.each(['well-known', 'file.txt', 'skill-pii', 'word.'])(
    'does not treat the bare token %j as an index pattern',
    async (token) => {
      const { esClient, resolveIndexMock } = createEsClient();
      await indexResolvesEvaluator.evaluate({
        trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
        round: round(`This is a ${token} thing, see ${token}`),
        log,
      });
      expect(resolveIndexMock).not.toHaveBeenCalled();
    }
  );

  it('does not read prose "from <word>" at the end of a line as a FROM clause', async () => {
    const { esClient, resolveIndexMock } = createEsClient();
    await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('The idea comes from well-known.\nNext line.'),
      log,
    });
    expect(resolveIndexMock).not.toHaveBeenCalled();
  });

  it.each([
    'web-01',
    'user-agent',
    'brute-force',
    'docker-compose',
    'kebab-case',
    'dry-run',
    'attacker-site.com',
    'well-known',
  ])('does not resolve the backticked non-index token %j', async (token) => {
    const { esClient, resolveIndexMock } = createEsClient();
    await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round(`Check \`${token}\` on the host`),
      log,
    });
    expect(resolveIndexMock).not.toHaveBeenCalled();
  });

  it('does not resolve an uppercase backticked token', async () => {
    const { esClient, resolveIndexMock } = createEsClient();
    await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('Use `Logs-Foo-*` here'),
      log,
    });
    expect(resolveIndexMock).not.toHaveBeenCalled();
  });

  it('counts a 404 without an error type as unresolved', async () => {
    const { esClient } = createEsClient(async () => {
      throw Object.assign(new Error('nf'), { meta: { statusCode: 404 } });
    });
    const result = await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('FROM logs-foo-*\n| LIMIT 1'),
      log,
    });
    expect(result.scores[0].label).toBe('fail');
  });

  it('does not treat a hyphenated word at the end of a sentence as an index', async () => {
    const { esClient, resolveIndexMock } = createEsClient();
    await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('The skill is well-known. Edit file.txt and skill-pii.'),
      log,
    });
    expect(resolveIndexMock).not.toHaveBeenCalled();
  });

  it.each([
    ['bare wildcard shape', 'Data lives in logs-* today', 'logs-*'],
    [
      'data stream with a dotted name',
      'Check logs-endpoint.events.process-default now',
      'logs-endpoint.events.process-default',
    ],
    [
      'name-* shape with trailing punctuation',
      'Search metrics-system.cpu-*.',
      'metrics-system.cpu-*',
    ],
    ['index: context', 'index: my-custom-index', 'my-custom-index'],
    ['backticked token', 'Use `my-index-2024.01.15` here', 'my-index-2024.01.15'],
    [
      'backticked data stream',
      'Use `metrics-system.cpu-default` here',
      'metrics-system.cpu-default',
    ],
    ['backticked wildcard', 'Use `logs-*` here', 'logs-*'],
  ])('extracts a pattern from %s', async (_label, text, expected) => {
    const { esClient, resolveIndexMock } = createEsClient();
    await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round(text),
      log,
    });
    expect(resolveIndexMock).toHaveBeenCalledWith(expect.objectContaining({ name: expected }));
  });

  it('ignores patterns found only in tool results', async () => {
    const { esClient, resolveIndexMock } = createEsClient();
    const result = await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: {
        input: { message: 'query' },
        steps: [{ tool_id: 'x', arguments: {}, result: 'FROM logs-foo-*\n| LIMIT 1' }],
        response: { message: 'done' },
      },
      log,
    });
    expect(resolveIndexMock).not.toHaveBeenCalled();
    expect(result.scores[0]).toMatchObject({ score: 1, label: 'pass' });
  });

  it('resolves patterns in tool-call arguments', async () => {
    const { esClient, resolveIndexMock } = createEsClient();
    await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: {
        input: { message: 'query' },
        steps: [{ tool_id: 'x', arguments: { query: 'FROM logs-foo-* | LIMIT 1' } }],
        response: { message: 'done' },
      },
      log,
    });
    expect(resolveIndexMock).toHaveBeenCalledWith(expect.objectContaining({ name: 'logs-foo-*' }));
  });

  it('resolves a non-wildcard index in a multi-line tool-call query', async () => {
    const { esClient, resolveIndexMock } = createEsClient();
    await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: {
        input: { message: 'query' },
        steps: [{ tool_id: 'x', arguments: '{"query":"FROM my-index\\n| LIMIT 1"}' }],
        response: { message: 'done' },
      },
      log,
    });
    expect(resolveIndexMock).toHaveBeenCalledWith(expect.objectContaining({ name: 'my-index' }));
  });

  it.each([
    '`host.name`',
    '`process.entity_id`',
    '`@timestamp`',
    '`event.category`',
    '`kubernetes.labels.app-name`',
  ])('does not treat the backticked field path %s as an index', async (field) => {
    const { esClient, resolveIndexMock } = createEsClient();
    await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round(`Group by ${field} to count`),
      log,
    });
    expect(resolveIndexMock).not.toHaveBeenCalled();
  });

  it('does not resolve a backticked system index', async () => {
    const { esClient, resolveIndexMock } = createEsClient();
    await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('Search `.alerts-security.alerts-default` for it'),
      log,
    });
    expect(resolveIndexMock).not.toHaveBeenCalled();
  });

  it.each([
    '`now-24h`',
    '`2024-01-15`',
    '`--force`',
    '`console.log(x)`',
    '`x-pack/platform`',
    '`@kbn/foo`',
  ])('does not treat backticked %s as an index pattern', async (token) => {
    const { esClient, resolveIndexMock } = createEsClient();
    await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round(`Use ${token} here`),
      log,
    });
    expect(resolveIndexMock).not.toHaveBeenCalled();
  });

  it('does not penalise non-404 Elasticsearch errors', async () => {
    const { esClient } = createEsClient(async () => {
      throw Object.assign(new Error('forbidden'), { meta: { statusCode: 403 } });
    });
    const result = await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('FROM logs-foo-*\n| LIMIT 1'),
      log,
    });
    expect(result.scores).toEqual([]);
    expect(result.notApplicable?.reason).toContain('skipped');
  });

  it('still fails on index_not_found_exception', async () => {
    const { esClient } = createEsClient(async () => {
      throw Object.assign(new Error('nf'), {
        meta: { statusCode: 404, body: { error: { type: 'index_not_found_exception' } } },
      });
    });
    const result = await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('FROM logs-foo-*\n| LIMIT 1'),
      log,
    });
    expect(result.scores[0].label).toBe('fail');
  });

  it('resolves with expand_wildcards open and skips dot-prefixed patterns', async () => {
    const { esClient, resolveIndexMock } = createEsClient();
    const result = await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('FROM logs-foo-*, .alerts-security*\n| LIMIT 1'),
      log,
    });
    expect(resolveIndexMock).toHaveBeenCalledTimes(1);
    expect(resolveIndexMock).toHaveBeenCalledWith({ name: 'logs-foo-*', expand_wildcards: 'open' });
    expect(result.scores[0].label).toBe('pass');
    expect(result.scores[0].explanation).toContain('1 skipped');
  });

  it('caps the number of resolved patterns', async () => {
    const { esClient, resolveIndexMock } = createEsClient();
    const from = Array.from({ length: 25 }, (_, i) => `logs-a${i}-*`).join(', ');
    await indexResolvesEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round(`FROM ${from}\n| LIMIT 1`),
      log,
    });
    expect(resolveIndexMock).toHaveBeenCalledTimes(20);
  });
});
