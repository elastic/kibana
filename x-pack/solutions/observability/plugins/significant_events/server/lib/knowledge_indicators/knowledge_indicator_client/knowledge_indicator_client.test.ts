/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import {
  KnowledgeIndicatorClient,
  type KnowledgeIndicatorClientDeps,
} from './knowledge_indicator_client';
import { computeFeatureUuid } from '@kbn/significant-events-schema';
import {
  computeRevisionId,
  type StoredFeatureKnowledgeIndicator,
  type StoredKnowledgeIndicator,
  type StoredQueryKnowledgeIndicator,
  type StoredTombstone,
  type StoredVisualizationKnowledgeIndicator,
} from '../data_stream';
import type { SignificantEventsAlertingContext } from '../../significant_events/alerting/significant_events_alerting_context';
import { ALERTS_READER_V2 } from '../../significant_events/alerting/alerts_reader';
import { KI_TYPE_FEATURE, KI_TYPE_QUERY, KI_TYPE_VISUALIZATION } from '../fields';

jest.mock('../../significant_events/latest_source_query', () => {
  const actual = jest.requireActual('../../significant_events/latest_source_query');
  return {
    ...actual,
    executeAndDecodeSource: jest.fn(),
    queryEsql: jest.fn(),
  };
});

jest.mock('../../significant_events/run_esql_query');

// Resolve backoff sleeps instantly so the inference retry path runs without waiting.
jest.mock('timers/promises', () => ({
  ...jest.requireActual('timers/promises'),
  setTimeout: jest.fn().mockResolvedValue(undefined),
}));

import { executeAndDecodeSource, queryEsql } from '../../significant_events/latest_source_query';
import { runEsqlQuery } from '../../significant_events/run_esql_query';
import { REVISION_SIZE_LIMIT } from './revision_reader';

const SPACE = 'marketing';
const SOURCE = 'logs-app';

// Mirrors the server-side derivation: the stored document `id` is the
// deterministic uuid computed from (slug, source_id).
function featureUuid(slug: string): string {
  return computeFeatureUuid({ id: slug, source_id: SOURCE });
}

function createFeatureDoc(
  overrides: Partial<StoredFeatureKnowledgeIndicator> & { slug?: string } = {}
): StoredFeatureKnowledgeIndicator {
  const { slug = 'feat-1', ...rest } = overrides;
  const doc = {
    '@timestamp': '2026-01-01T00:00:00.000Z',
    id: featureUuid(slug),
    type: KI_TYPE_FEATURE,
    'source.id': SOURCE,
    title: 'Some entity',
    description: 'desc',
    feature: {
      slug,
      type: 'entity',
      subtype: 'service',
      properties: { name: 'checkout' },
      confidence: 80,
    },
    ...rest,
  };
  return { revision_id: revisionIdOf(doc), ...doc };
}

const revisionIdOf = ({
  id,
  '@timestamp': timestamp,
}: Pick<StoredKnowledgeIndicator, 'id' | '@timestamp'>): string =>
  computeRevisionId({ id, timestamp });

function createComputedFeatureDoc(): StoredFeatureKnowledgeIndicator {
  return createFeatureDoc({
    id: 'computed-1-uuid',
    feature: {
      slug: 'computed-1',
      type: 'dataset_analysis',
      properties: {},
      confidence: 100,
    },
  });
}

function createAlertingContext(
  rulesManagementClient: SignificantEventsAlertingContext['rulesClient']
): SignificantEventsAlertingContext {
  return {
    alertsReader: ALERTS_READER_V2,
    rulesClient: rulesManagementClient,
    alertingV2RulesClient: {} as SignificantEventsAlertingContext['alertingV2RulesClient'],
  };
}

function makeClient(depsOverrides: Partial<KnowledgeIndicatorClientDeps> = {}): {
  client: KnowledgeIndicatorClient;
  create: jest.Mock;
  runEsql: jest.Mock;
  logger: Logger;
  findSourceIdsWithOwnedRules: jest.Mock;
} {
  const create = jest.fn().mockResolvedValue({ errors: false, items: [] });
  const dataStreamClient = {
    create,
  } as unknown as KnowledgeIndicatorClientDeps['dataStreamClient'];
  const logger = loggerMock.create() as unknown as Logger;
  const deps: KnowledgeIndicatorClientDeps = {
    dataStreamClient,
    esClient: {} as KnowledgeIndicatorClientDeps['esClient'],
    soClient: {} as KnowledgeIndicatorClientDeps['soClient'],
    logger,
    space: SPACE,
    ...depsOverrides,
  };
  const findSourceIdsWithOwnedRules = jest.fn().mockResolvedValue([]);
  const rulesManagementClient = {
    createRule: jest.fn().mockResolvedValue(undefined),
    bulkCreateRules: jest
      .fn()
      .mockImplementation((rules: Array<{ id: string }>) =>
        Promise.resolve({ createdIds: rules.map(({ id }) => id) })
      ),
    updateRule: jest.fn().mockResolvedValue(undefined),
    bulkDeleteRules: jest.fn().mockResolvedValue(undefined),
    setRulesEnabled: jest.fn().mockResolvedValue(undefined),
    findExistingRuleIds: jest.fn().mockResolvedValue([]),
    findRuleEnabledStates: jest.fn().mockResolvedValue(new Map()),
    findOwnedRuleIds: jest.fn().mockResolvedValue([]),
    findSourceIdsWithOwnedRules,
    findRuleIdsByTagPrefix: jest.fn().mockResolvedValue([]),
    findSourceIdsWithRulesInState: jest.fn().mockResolvedValue([]),
  };
  const client = new KnowledgeIndicatorClient(
    deps,
    true,
    createAlertingContext(rulesManagementClient)
  );
  return {
    client,
    create,
    runEsql: executeAndDecodeSource as jest.Mock,
    logger,
    findSourceIdsWithOwnedRules,
  };
}

beforeEach(() => {
  (executeAndDecodeSource as jest.Mock).mockReset();
  (queryEsql as jest.Mock).mockReset();
  (runEsqlQuery as jest.Mock).mockReset();
});

describe('KnowledgeIndicatorClient.bulk', () => {
  describe('space and source keying', () => {
    it('stamps every write with the client space and keys documents by source.id', async () => {
      const { client, create } = makeClient();

      await client.bulk(SOURCE, [
        {
          index: {
            feature: {
              id: 'feat-1',
              type: 'entity',
              description: 'desc',
              properties: {},
              confidence: 80,
            },
          },
        },
      ]);

      expect(create).toHaveBeenCalledTimes(1);
      const [{ space, documents }] = create.mock.calls[0];
      expect(space).toBe(SPACE);
      const written = documents[0] as StoredFeatureKnowledgeIndicator;
      expect(written['source.id']).toBe(SOURCE);
      expect(written).not.toHaveProperty('stream.name');
    });
  });

  describe('exclude', () => {
    it('reads the latest revision and appends a new one with excluded=true', async () => {
      const { client, create, runEsql } = makeClient();
      const latest = createFeatureDoc();
      runEsql.mockResolvedValueOnce({ hits: [latest] });

      const result = await client.bulk(SOURCE, [{ exclude: { id: latest.id } }]);

      expect(result).toEqual({ applied: 1, skipped: 0 });
      expect(create).toHaveBeenCalledTimes(1);
      const [{ documents }] = create.mock.calls[0];
      expect(documents).toHaveLength(1);
      const written = documents[0] as StoredFeatureKnowledgeIndicator;
      expect(written.id).toBe(latest.id);
      expect(written.type).toBe(KI_TYPE_FEATURE);
      expect(written.excluded).toBe(true);
      // Payload preserved
      expect(written.feature).toEqual(latest.feature);
      expect(written.title).toBe(latest.title);
      // Fresh @timestamp
      expect(written['@timestamp']).not.toBe(latest['@timestamp']);
    });

    it('skips computed features', async () => {
      const { client, create, runEsql } = makeClient();
      runEsql.mockResolvedValueOnce({ hits: [createComputedFeatureDoc()] });

      const result = await client.bulk(SOURCE, [{ exclude: { id: 'computed-1' } }]);

      expect(result).toEqual({ applied: 0, skipped: 1 });
      expect(create).not.toHaveBeenCalled();
    });

    it('skips when the latest revision is already excluded', async () => {
      const { client, create, runEsql } = makeClient();
      runEsql.mockResolvedValueOnce({ hits: [createFeatureDoc({ excluded: true })] });

      const result = await client.bulk(SOURCE, [{ exclude: { id: 'feat-1' } }]);

      expect(result).toEqual({ applied: 0, skipped: 1 });
      expect(create).not.toHaveBeenCalled();
    });

    it('skips unknown ids', async () => {
      const { client, create, runEsql } = makeClient();
      runEsql.mockResolvedValueOnce({ hits: [] });

      const result = await client.bulk(SOURCE, [{ exclude: { id: 'missing' } }]);

      expect(result).toEqual({ applied: 0, skipped: 1 });
      expect(create).not.toHaveBeenCalled();
    });
  });

  describe('restore', () => {
    it('reads the latest revision and re-indexes with excluded cleared and fresh timestamps', async () => {
      const { client, create, runEsql } = makeClient();
      const latest = createFeatureDoc({ excluded: true });
      runEsql.mockResolvedValueOnce({ hits: [latest] });

      const result = await client.bulk(SOURCE, [{ restore: { id: latest.id } }]);

      expect(result).toEqual({ applied: 1, skipped: 0 });
      expect(runEsql).toHaveBeenCalledTimes(1);
      expect(create).toHaveBeenCalledTimes(1);
      const [{ documents }] = create.mock.calls[0];
      expect(documents).toHaveLength(1);
      const written = documents[0] as StoredFeatureKnowledgeIndicator;
      expect(written.id).toBe(latest.id);
      expect(written.type).toBe(KI_TYPE_FEATURE);
      expect(written.excluded).toBeUndefined();
      // Payload preserved
      expect(written.feature).toEqual(latest.feature);
      expect(written.title).toBe(latest.title);
      // Fresh @timestamp
      expect(written['@timestamp']).not.toBe(latest['@timestamp']);
    });

    it('skips unknown ids', async () => {
      const { client, create, runEsql } = makeClient();
      runEsql.mockResolvedValueOnce({ hits: [] });

      const result = await client.bulk(SOURCE, [{ restore: { id: 'missing' } }]);

      expect(result).toEqual({ applied: 0, skipped: 1 });
      expect(create).not.toHaveBeenCalled();
    });

    it('skips computed features', async () => {
      const { client, create, runEsql } = makeClient();
      runEsql.mockResolvedValueOnce({ hits: [createComputedFeatureDoc()] });

      const result = await client.bulk(SOURCE, [{ restore: { id: 'computed-1' } }]);

      expect(result).toEqual({ applied: 0, skipped: 1 });
      expect(create).not.toHaveBeenCalled();
    });
  });

  describe('durability', () => {
    it('re-indexes a durable feature without expires_at, payload and exclusion preserved', async () => {
      const { client, create, runEsql } = makeClient();
      const latest = createFeatureDoc({ expires_at: '2026-02-01T00:00:00.000Z', excluded: true });
      runEsql.mockResolvedValueOnce({ hits: [latest] });

      const result = await client.bulk(SOURCE, [{ durability: { id: latest.id, durable: true } }]);

      expect(result).toEqual({ applied: 1, skipped: 0 });
      const [{ documents }] = create.mock.calls[0];
      const written = documents[0] as StoredFeatureKnowledgeIndicator;
      expect(written.id).toBe(latest.id);
      expect(written).not.toHaveProperty('expires_at');
      expect(written.excluded).toBe(true);
      expect(written.feature).toEqual(latest.feature);
    });

    it('gives an expiring feature a fresh expires_at', async () => {
      const { client, create, runEsql } = makeClient();
      const latest = createFeatureDoc();
      runEsql.mockResolvedValueOnce({ hits: [latest] });

      await client.bulk(SOURCE, [{ durability: { id: latest.id, durable: false } }]);

      const [{ documents }] = create.mock.calls[0];
      const written = documents[0] as StoredFeatureKnowledgeIndicator;
      expect(Date.parse(written.expires_at ?? '')).toBeGreaterThan(Date.now());
    });

    it('skips unknown ids and computed features', async () => {
      const { client, create, runEsql } = makeClient();
      runEsql.mockResolvedValueOnce({ hits: [createComputedFeatureDoc()] });

      const result = await client.bulk(SOURCE, [
        { durability: { id: 'computed-1-uuid', durable: true } },
        { durability: { id: 'missing', durable: true } },
      ]);

      expect(result).toEqual({ applied: 0, skipped: 2 });
      expect(create).not.toHaveBeenCalled();
    });
  });

  describe('disabled source guard', () => {
    // A plain function keeps the generic `withSourceWrite` signature; the spy records the call.
    const trackSourceWrite = () => {
      const spy = jest.fn();
      const withSourceWrite: NonNullable<KnowledgeIndicatorClientDeps['withSourceWrite']> = (
        sourceId,
        run,
        options
      ) => {
        spy(sourceId, run, options);
        return run();
      };
      return { spy, withSourceWrite };
    };

    it('lets delete and exclude through a disabled source', async () => {
      const { spy, withSourceWrite } = trackSourceWrite();
      const { client, runEsql } = makeClient({ withSourceWrite });
      runEsql.mockResolvedValue({ hits: [] });

      await client.bulk(SOURCE, [
        { delete: { type: KI_TYPE_FEATURE, id: 'feat-1' } },
        { exclude: { id: 'feat-2' } },
      ]);

      expect(spy).toHaveBeenCalledWith(SOURCE, expect.any(Function), {
        allowDisabled: true,
      });
    });

    it('keeps index and restore guarded against a disabled source', async () => {
      const { spy, withSourceWrite } = trackSourceWrite();
      const { client, runEsql } = makeClient({ withSourceWrite });
      runEsql.mockResolvedValue({ hits: [] });

      await client.bulk(SOURCE, [
        { delete: { type: KI_TYPE_FEATURE, id: 'feat-1' } },
        { restore: { id: 'feat-2' } },
      ]);

      expect(spy).toHaveBeenCalledWith(SOURCE, expect.any(Function), {
        allowDisabled: false,
      });
    });
  });

  describe('source write lease', () => {
    it('releases the lease between inference retries instead of holding it across the backoff', async () => {
      const leaseEvents: string[] = [];
      const withSourceWrite: NonNullable<KnowledgeIndicatorClientDeps['withSourceWrite']> = async (
        _sourceId,
        run
      ) => {
        leaseEvents.push('acquire');
        try {
          return await run();
        } finally {
          leaseEvents.push('release');
        }
      };
      const { client, create } = makeClient({ withSourceWrite });
      create.mockResolvedValueOnce({
        errors: true,
        items: [{ create: { status: 429, error: { type: 'inference_failure', reason: 'busy' } } }],
      });

      const result = await client.bulk(SOURCE, [
        {
          index: {
            feature: {
              id: 'feat-1',
              type: 'entity',
              description: 'desc',
              properties: {},
              confidence: 80,
            },
          },
        },
      ]);

      expect(result).toEqual({ applied: 1, skipped: 0 });
      expect(create).toHaveBeenCalledTimes(2);
      // Every acquire is closed before the next one, so the backoff waited unleased.
      expect(leaseEvents).toEqual(['acquire', 'release', 'acquire', 'release']);
    });
  });

  describe('delete', () => {
    it('reads the latest revision and appends a tombstone for known ids', async () => {
      const { client, create, runEsql } = makeClient();
      runEsql.mockResolvedValueOnce({ hits: [createFeatureDoc({ id: 'feat-1' })] });

      const result = await client.bulk(SOURCE, [
        { delete: { type: KI_TYPE_FEATURE, id: 'feat-1' } },
      ]);

      expect(result).toEqual({ applied: 1, skipped: 0 });
      expect(runEsql).toHaveBeenCalledTimes(1);
      expect(create).toHaveBeenCalledTimes(1);
      const [{ documents }] = create.mock.calls[0];
      const written = documents[0] as StoredTombstone;
      expect(written.deleted).toBe(true);
    });

    it('skips unknown ids', async () => {
      const { client, create, runEsql } = makeClient();
      runEsql.mockResolvedValueOnce({ hits: [] });

      const result = await client.bulk(SOURCE, [
        { delete: { type: KI_TYPE_FEATURE, id: 'non-existent' } },
      ]);

      expect(result).toEqual({ applied: 0, skipped: 1 });
      expect(create).not.toHaveBeenCalled();
    });
  });
});

function createVisualizationDoc(id: string): StoredVisualizationKnowledgeIndicator {
  const doc = {
    '@timestamp': '2026-01-01T00:00:00.000Z',
    id,
    type: KI_TYPE_VISUALIZATION,
    'source.id': SOURCE,
    title: `Chart ${id}`,
    description: 'desc',
    visualization: {
      esql: 'FROM logs-* | STATS count = COUNT(*) BY minute = BUCKET(@timestamp, 1m)',
      chart_type: 'line' as const,
      x: 'minute',
      y: ['count'],
      features: [{ id: 'feat-1' }],
    },
  };
  return { revision_id: revisionIdOf(doc), ...doc };
}

describe('KnowledgeIndicatorClient visualizations', () => {
  it('replaceSourceVisualizations writes the new set and tombstones the ones left out', async () => {
    const { client, create, runEsql } = makeClient();
    const stored = [createVisualizationDoc('v-keep'), createVisualizationDoc('v-old')];
    runEsql.mockResolvedValue({ hits: stored });

    await client.replaceSourceVisualizations(SOURCE, [
      fromStoredVisualizationFixture('v-keep'),
      fromStoredVisualizationFixture('v-new'),
    ]);

    const written = create.mock.calls.flatMap(([{ documents }]) => documents);
    expect(
      written
        .filter((doc: StoredKnowledgeIndicator) => !('deleted' in doc))
        .map(({ id }: StoredKnowledgeIndicator) => id)
        .sort()
    ).toEqual(['v-keep', 'v-new']);
    expect(written.filter((doc: StoredKnowledgeIndicator) => 'deleted' in doc)).toEqual([
      expect.objectContaining({ id: 'v-old', type: KI_TYPE_VISUALIZATION, deleted: true }),
    ]);
  });

  it('never returns a visualization KI as a query', async () => {
    const { client, runEsql } = makeClient();
    runEsql.mockResolvedValueOnce({ hits: [createVisualizationDoc('v-1')] });

    await expect(client.getQueryLinks([SOURCE], { ruleUnbacked: 'include' })).resolves.toEqual([]);
  });
});

function fromStoredVisualizationFixture(id: string) {
  const { visualization, title, description } = createVisualizationDoc(id);
  return {
    id,
    title,
    description,
    esql: { query: visualization.esql },
    chart_type: visualization.chart_type,
    x: visualization.x,
    y: visualization.y,
    features: visualization.features,
  };
}

describe('KnowledgeIndicatorClient.deleteIndicators', () => {
  it('tombstones every active revision when the create succeeds', async () => {
    const { client, create, runEsql } = makeClient();
    runEsql.mockResolvedValueOnce({
      hits: [createFeatureDoc({ id: 'feat-1' }), createFeatureDoc({ id: 'feat-2' })],
    });

    await client.deleteIndicators(SOURCE);

    expect(create).toHaveBeenCalledTimes(1);
    const [{ documents }] = create.mock.calls[0];
    expect(documents).toHaveLength(2);
    expect(documents.every((d: StoredTombstone) => d.deleted === true)).toBe(true);
  });

  it('throws and reports no change when the tombstone write reports errors', async () => {
    const onWrite = jest.fn();
    const { client, create, runEsql } = makeClient({ onWrite });
    runEsql.mockResolvedValueOnce({ hits: [createFeatureDoc({ id: 'feat-1' })] });
    create.mockResolvedValueOnce({
      errors: true,
      items: [
        {
          create: { status: 500, error: { type: 'es_rejected_execution_exception', reason: 'x' } },
        },
      ],
    });

    await expect(client.deleteIndicators(SOURCE)).rejects.toThrow(/Failed to delete indicators/);
    // A change reported before the write commits would let a subscriber re-read stale state.
    expect(onWrite).not.toHaveBeenCalled();
  });

  it('is a no-op when there are no active revisions', async () => {
    const { client, create, runEsql } = makeClient();
    runEsql.mockResolvedValueOnce({ hits: [] });

    await client.deleteIndicators(SOURCE);

    expect(create).not.toHaveBeenCalled();
  });
});

describe('KnowledgeIndicatorClient onWrite', () => {
  it('reports the source once a bulk write commits', async () => {
    const onWrite = jest.fn();
    const { client, runEsql } = makeClient({ onWrite });
    runEsql.mockResolvedValueOnce({ hits: [createFeatureDoc({ id: 'feat-1' })] });

    await client.bulk(SOURCE, [{ delete: { type: KI_TYPE_FEATURE, id: 'feat-1' } }]);

    expect(onWrite).toHaveBeenCalledTimes(1);
    expect(onWrite).toHaveBeenCalledWith(SOURCE);
  });
});

describe('KnowledgeIndicatorClient.getSourceIdsWithKnowledgeIndicators', () => {
  const runEsql = runEsqlQuery as jest.Mock;

  // ES|QL is columnar; the enumeration projects a single `sourceId` column.
  const sourceIdResponse = (names: unknown[]) => ({
    columns: [{ name: 'sourceId', type: 'keyword' }],
    values: names.map((name) => [name]),
  });

  it('returns distinct source ids in the order ES|QL yields them', async () => {
    const { client } = makeClient();
    runEsql.mockResolvedValueOnce(sourceIdResponse(['logs.nginx', 'logs.apache']));

    await expect(client.getSourceIdsWithKnowledgeIndicators()).resolves.toEqual([
      'logs.nginx',
      'logs.apache',
    ]);
  });

  it('aggregates by source.id so the cap bounds distinct sources, not KIs', async () => {
    const { client } = makeClient();
    runEsql.mockResolvedValueOnce(sourceIdResponse(['logs.nginx']));

    await client.getSourceIdsWithKnowledgeIndicators();

    const printed = runEsql.mock.calls[0][1] as string;
    expect(printed).toContain('STATS');
    expect(printed).toContain('source.id');
    expect(printed).toContain(`LIMIT ${REVISION_SIZE_LIMIT}`);
  });

  it('returns [] when the data stream does not exist yet', async () => {
    const { client } = makeClient();
    runEsql.mockResolvedValueOnce(undefined);

    await expect(client.getSourceIdsWithKnowledgeIndicators()).resolves.toEqual([]);
  });

  it('warns when the result hits the cap so partial coverage is observable', async () => {
    const { client, logger } = makeClient();
    const names = Array.from({ length: REVISION_SIZE_LIMIT }, (_, i) => `logs.stream-${i}`);
    runEsql.mockResolvedValueOnce(sourceIdResponse(names));

    await client.getSourceIdsWithKnowledgeIndicators();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining(`REVISION_SIZE_LIMIT (${REVISION_SIZE_LIMIT})`)
    );
  });
});

describe('KnowledgeIndicatorClient.getSourceIdsToReconcile', () => {
  const runEsql = runEsqlQuery as jest.Mock;

  it('unions KI-bearing sources with owned-rule sources, deduped', async () => {
    const { client, findSourceIdsWithOwnedRules } = makeClient();
    runEsql.mockResolvedValueOnce({
      columns: [{ name: 'sourceId', type: 'keyword' }],
      values: [['logs.nginx'], ['logs.apache']],
    });
    // logs.apache overlaps; logs.orphan has a rule but no active KI.
    findSourceIdsWithOwnedRules.mockResolvedValueOnce(['logs.apache', 'logs.orphan']);

    const result = await client.getSourceIdsToReconcile();

    expect(new Set(result)).toEqual(new Set(['logs.nginx', 'logs.apache', 'logs.orphan']));
    expect(result).toHaveLength(3);
  });
});

describe('KnowledgeIndicatorClient.getFeatures', () => {
  const printedQueryFor = (runEsql: jest.Mock): string => {
    const query = runEsql.mock.calls[0][1] as { print: () => string };
    return query.print();
  };

  it('hides excluded features by default', async () => {
    const { client, runEsql } = makeClient();
    runEsql.mockResolvedValueOnce({ hits: [createFeatureDoc()] });

    await client.getFeatures(SOURCE);

    expect(runEsql).toHaveBeenCalledTimes(1);
    // The default filter must include `excluded` — distinct from the
    // tombstone-only filter applied when includeExcluded=true.
    expect(printedQueryFor(runEsql)).toContain('excluded');
  });

  it('returns active and excluded merged when includeExcluded is set', async () => {
    const { client, runEsql } = makeClient();
    const active = createFeatureDoc({ slug: 'a' });
    const excluded = createFeatureDoc({ slug: 'b', excluded: true });
    runEsql.mockResolvedValueOnce({ hits: [active, excluded] });

    const { hits } = await client.getFeatures(SOURCE, { includeExcluded: true });

    expect(hits).toHaveLength(2);
    // includeExcluded relaxes back to the tombstone-only filter — should not
    // mention `excluded`.
    expect(printedQueryFor(runEsql)).not.toContain('excluded');
    expect(hits.find((h) => h.id === 'b')?.excluded).toBe(true);
  });

  it('applies feature.type filter when options.type is provided', async () => {
    const { client, runEsql } = makeClient();
    runEsql.mockResolvedValueOnce({ hits: [] });

    await client.getFeatures(SOURCE, { type: ['entity'] });

    expect(runEsql).toHaveBeenCalledTimes(1);
    expect(printedQueryFor(runEsql)).toContain('feature.type');
  });
});

describe('KnowledgeIndicatorClient.getLatestRevisionTimestamp', () => {
  const runEsql = jest.mocked(runEsqlQuery);
  const timestampResponse = (values: Array<Array<string | null>>) => ({
    columns: [{ name: 'latest_timestamp', type: 'date' }],
    values,
  });

  it('returns the aggregated timestamp', async () => {
    const { client } = makeClient();
    const timestamp = '2026-05-01T00:00:00.000Z';
    runEsql.mockResolvedValueOnce(timestampResponse([[timestamp]]));

    await expect(client.getLatestRevisionTimestamp(SOURCE)).resolves.toEqual({
      '@timestamp': timestamp,
    });
  });

  it.each([
    { scenario: 'the aggregate is null', values: [[null]] },
    { scenario: 'the response has no rows', values: [] },
  ])('returns null when $scenario', async ({ values }) => {
    const { client } = makeClient();
    runEsql.mockResolvedValueOnce(timestampResponse(values));

    await expect(client.getLatestRevisionTimestamp(SOURCE)).resolves.toBeNull();
  });

  it('returns null when the data stream does not exist yet', async () => {
    const { client } = makeClient();
    runEsql.mockResolvedValueOnce(undefined);

    await expect(client.getLatestRevisionTimestamp(SOURCE)).resolves.toBeNull();
  });

  it('propagates query errors', async () => {
    const { client } = makeClient();
    const error = new Error('ES|QL query failed');
    runEsql.mockRejectedValueOnce(error);

    await expect(client.getLatestRevisionTimestamp(SOURCE)).rejects.toBe(error);
  });

  it('aggregates in one query after selecting and filtering the latest revisions', async () => {
    const { client } = makeClient();
    runEsql.mockResolvedValueOnce(timestampResponse([[null]]));

    await client.getLatestRevisionTimestamp(SOURCE, { types: ['entity', 'metric'] });

    expect(runEsql).toHaveBeenCalledTimes(1);
    expect(executeAndDecodeSource).not.toHaveBeenCalled();
    const [, query] = runEsql.mock.calls[0];
    expect(query.split(' | ')).toEqual([
      'FROM .significant_events-knowledge_indicators METADATA _id',
      `WHERE \`kibana.space_ids\` == "${SPACE}"`,
      `WHERE (type IN ("feature")) AND (\`source.id\` IN ("${SOURCE}"))`,
      'INLINE STATS latest_ts = MAX(@timestamp) BY `source.id`, type, id',
      'WHERE @timestamp == latest_ts',
      'INLINE STATS tiebreaker_id = MAX(_id) BY `source.id`, type, id',
      'WHERE _id == tiebreaker_id',
      'WHERE (deleted IS NULL OR deleted == FALSE) AND (excluded IS NULL OR excluded == FALSE) ' +
        'AND (expires_at IS NULL OR expires_at >= NOW()) AND (`feature.type` IN ("entity", "metric"))',
      'STATS latest_timestamp = MAX(@timestamp)',
    ]);
  });

  it('includes all feature types when the filter is empty', async () => {
    const { client } = makeClient();
    runEsql.mockResolvedValueOnce(timestampResponse([[null]]));

    await client.getLatestRevisionTimestamp(SOURCE, { types: [] });

    const [, query] = runEsql.mock.calls[0];
    expect(query).not.toContain('feature.type');
  });
});

describe('KnowledgeIndicatorClient.getExcludedFeatures', () => {
  const printedQueryFor = (runEsql: jest.Mock): string => {
    const query = runEsql.mock.calls[0][1] as { print: () => string };
    return query.print();
  };

  it('returns excluded features in the order returned by ES|QL (sort pushed into query)', async () => {
    const { client, runEsql } = makeClient();
    const older = createFeatureDoc({
      slug: 'old',
      excluded: true,
      '@timestamp': '2026-01-01T00:00:00.000Z',
    });
    const newer = createFeatureDoc({
      slug: 'new',
      excluded: true,
      '@timestamp': '2026-02-01T00:00:00.000Z',
    });
    // ES|QL returns newest-first (DESC); the client preserves that order.
    runEsql.mockResolvedValueOnce({ hits: [newer, older] });

    const { hits } = await client.getExcludedFeatures(SOURCE);

    expect(hits.map((h) => h.id)).toEqual(['new', 'old']);
    expect(hits.every((h) => h.excluded === true)).toBe(true);
  });

  it('includes a @timestamp DESC sort in the ES|QL query', async () => {
    const { client, runEsql } = makeClient();
    runEsql.mockResolvedValueOnce({ hits: [] });

    await client.getExcludedFeatures(SOURCE);

    expect(runEsql).toHaveBeenCalledTimes(1);
    const printed = printedQueryFor(runEsql);
    expect(printed).toContain('@timestamp');
    expect(printed.toUpperCase()).toContain('SORT');
    expect(printed.toUpperCase()).toContain('DESC');
  });
});

describe('KnowledgeIndicatorClient.bulk — lifecycle (expires_at)', () => {
  function createIndexFeatureOp(
    slug = 'feat-1',
    expiresAt?: string
  ): Extract<Parameters<KnowledgeIndicatorClient['bulk']>[1][number], { index: unknown }> {
    return {
      index: {
        feature: {
          id: slug,
          type: 'entity',
          description: 'desc',
          properties: {},
          confidence: 80,
          ...(expiresAt !== undefined ? { expires_at: expiresAt } : {}),
        },
      },
    };
  }

  it('index op without expires_at → durable (no prior read, no expires_at stored)', async () => {
    const { client, create, runEsql } = makeClient();

    await client.bulk(SOURCE, [createIndexFeatureOp('feat-1')]);

    // No ES|QL call: bulk never reads priors
    expect(runEsql).not.toHaveBeenCalled();
    const [{ documents }] = create.mock.calls[0];
    const written = documents[0] as StoredFeatureKnowledgeIndicator;
    expect(written.expires_at).toBeUndefined();
  });

  it('explicit expires_at → stored as-is, no prior read', async () => {
    const { client, create, runEsql } = makeClient();
    const explicitDeadline = '2099-12-31T00:00:00.000Z';

    await client.bulk(SOURCE, [createIndexFeatureOp('feat-1', explicitDeadline)]);

    expect(runEsql).not.toHaveBeenCalled();
    const [{ documents }] = create.mock.calls[0];
    const written = documents[0] as StoredFeatureKnowledgeIndicator;
    expect(written.expires_at).toBe(explicitDeadline);
  });

  it('exclude with managed prior → inherits managed (fresh expires_at)', async () => {
    const { client, create, runEsql } = makeClient();
    const prior = createFeatureDoc({ expires_at: '2026-01-01T00:00:00.000Z' });
    // prepareExcludes fetches prior for the exclude op
    runEsql.mockResolvedValueOnce({ hits: [prior] });

    await client.bulk(SOURCE, [{ exclude: { id: prior.id } }]);

    const [{ documents }] = create.mock.calls[0];
    const written = documents[0] as StoredFeatureKnowledgeIndicator;
    expect(written.excluded).toBe(true);
    expect(written.expires_at).toBeDefined();
    expect(written.expires_at! > '2026-01-01T00:00:00.000Z').toBe(true);
  });

  it('exclude with durable prior → no expires_at', async () => {
    const { client, create, runEsql } = makeClient();
    const prior = createFeatureDoc({});
    delete (prior as Partial<StoredFeatureKnowledgeIndicator>).expires_at;
    runEsql.mockResolvedValueOnce({ hits: [prior] });

    await client.bulk(SOURCE, [{ exclude: { id: prior.id } }]);

    const [{ documents }] = create.mock.calls[0];
    const written = documents[0] as StoredFeatureKnowledgeIndicator;
    expect(written.excluded).toBe(true);
    expect(written.expires_at).toBeUndefined();
  });

  it('restore with managed prior → inherits managed (fresh expires_at)', async () => {
    const { client, create, runEsql } = makeClient();
    const prior = createFeatureDoc({ excluded: true, expires_at: '2026-01-01T00:00:00.000Z' });
    runEsql.mockResolvedValueOnce({ hits: [prior] });

    await client.bulk(SOURCE, [{ restore: { id: prior.id } }]);

    const [{ documents }] = create.mock.calls[0];
    const written = documents[0] as StoredFeatureKnowledgeIndicator;
    expect(written.excluded).toBeUndefined();
    expect(written.expires_at).toBeDefined();
    expect(written.expires_at! > '2026-01-01T00:00:00.000Z').toBe(true);
  });

  it('restore with durable prior → no expires_at', async () => {
    const { client, create, runEsql } = makeClient();
    const prior = createFeatureDoc({ excluded: true });
    delete (prior as Partial<StoredFeatureKnowledgeIndicator>).expires_at;
    runEsql.mockResolvedValueOnce({ hits: [prior] });

    await client.bulk(SOURCE, [{ restore: { id: prior.id } }]);

    const [{ documents }] = create.mock.calls[0];
    const written = documents[0] as StoredFeatureKnowledgeIndicator;
    expect(written.excluded).toBeUndefined();
    expect(written.expires_at).toBeUndefined();
  });
});

describe('KnowledgeIndicatorClient.findIndicators search', () => {
  function makeClientWithRanker(): {
    client: KnowledgeIndicatorClient;
    runEsql: jest.Mock;
    rankEsql: jest.Mock;
    logger: Logger;
  } {
    const create = jest.fn().mockResolvedValue({ errors: false, items: [] });
    const dataStreamClient = {
      create,
    } as unknown as KnowledgeIndicatorClientDeps['dataStreamClient'];
    const logger = loggerMock.create() as unknown as Logger;
    const deps: KnowledgeIndicatorClientDeps = {
      dataStreamClient,
      esClient: {} as KnowledgeIndicatorClientDeps['esClient'],
      soClient: {} as KnowledgeIndicatorClientDeps['soClient'],
      logger,
      space: SPACE,
      searchEmbeddingModelResolver: jest.fn().mockResolvedValue({ kind: 'sparse' }),
    };
    const rulesManagementClient = {
      createRule: jest.fn().mockResolvedValue(undefined),
      bulkCreateRules: jest
        .fn()
        .mockImplementation((rules: Array<{ id: string }>) =>
          Promise.resolve({ createdIds: rules.map(({ id }) => id) })
        ),
      updateRule: jest.fn().mockResolvedValue(undefined),
      bulkDeleteRules: jest.fn().mockResolvedValue(undefined),
      setRulesEnabled: jest.fn().mockResolvedValue(undefined),
      findExistingRuleIds: jest.fn().mockResolvedValue([]),
      findRuleEnabledStates: jest.fn().mockResolvedValue(new Map()),
      findOwnedRuleIds: jest.fn().mockResolvedValue([]),
      findSourceIdsWithOwnedRules: jest.fn().mockResolvedValue([]),
      findRuleIdsByTagPrefix: jest.fn().mockResolvedValue([]),
      findSourceIdsWithRulesInState: jest.fn().mockResolvedValue([]),
    };
    const client = new KnowledgeIndicatorClient(
      deps,
      true,
      createAlertingContext(rulesManagementClient)
    );
    const rankEsql = queryEsql as jest.Mock;
    rankEsql.mockResolvedValue({ columns: [], values: [] });
    return { client, runEsql: executeAndDecodeSource as jest.Mock, rankEsql, logger };
  }

  const rankedResponse = (
    rows: Array<{
      id: string;
      'source.id': string;
      type: typeof KI_TYPE_FEATURE | typeof KI_TYPE_QUERY;
      '@timestamp': string;
      label?: string | null;
    }>
  ) => ({
    columns: [
      { name: 'id', type: 'keyword' },
      { name: 'source.id', type: 'keyword' },
      { name: 'type', type: 'keyword' },
      { name: '@timestamp', type: 'date' },
      { name: 'label', type: 'keyword' },
    ],
    values: rows.map((row) => [
      row.id,
      row['source.id'],
      row.type,
      row['@timestamp'],
      row.label === undefined ? 'semantic' : row.label,
    ]),
  });

  const latestRevisionResponse = (
    docs: Array<StoredFeatureKnowledgeIndicator | StoredQueryKnowledgeIndicator>
  ) => ({ hits: docs, esIds: [] });

  const rankRequest = (
    rankEsql: jest.Mock,
    call: number = 0
  ): { query: string; params: unknown[]; filter: unknown } => {
    const { query: rawQuery, filter } = rankEsql.mock.calls[call][0];
    const composerQuery = rawQuery as {
      toRequest: () => { query: string; params: unknown[] };
    };
    return { ...composerQuery.toRequest(), filter };
  };

  const revisionIdPredicate = (docs: StoredKnowledgeIndicator[]): string =>
    `revision_id IN (${docs.map((doc) => `"${doc.revision_id}"`).join(', ')})`;

  it('uses only feature fields when type is [feature]', async () => {
    const { client, runEsql, rankEsql } = makeClientWithRanker();
    runEsql.mockResolvedValueOnce(latestRevisionResponse([createFeatureDoc()]));

    await client.findIndicators(SOURCE, 'checkout', {
      types: [KI_TYPE_FEATURE],
      searchMode: 'keyword',
    });

    expect(rankEsql).toHaveBeenCalledTimes(1);
    const { query } = rankRequest(rankEsql);
    expect(query).toContain('TO_LOWER(`feature.type`) LIKE');
    expect(query).toContain('TO_LOWER(`feature.subtype`) LIKE');
    expect(query).toContain('MV_CONCAT(TO_LOWER(tags), " ") LIKE "*checkout*"');
    expect(query).not.toContain('query.esql');
    expect(query).not.toContain('query.features.id');
    expect(query).toContain('EVAL _score = CASE');
    expect(query).toContain('CASE(TO_LOWER(title) LIKE "*checkout*", 3.0, 0.0)');
    expect(query).toContain('CASE(TO_LOWER(description) LIKE "*checkout*", 2.0, 0.0)');
    expect(query).toContain('CASE(TO_LOWER(`feature.slug`) LIKE "*checkout*", 3.0, 0.0)');
  });

  it('uses only query fields when type is [query]', async () => {
    const { client, runEsql, rankEsql } = makeClientWithRanker();
    runEsql.mockResolvedValueOnce(latestRevisionResponse([createQueryDoc({ id: 'q-1' })]));

    await client.findIndicators(SOURCE, 'SELECT', {
      types: [KI_TYPE_QUERY],
      searchMode: 'keyword',
    });

    expect(rankEsql).toHaveBeenCalledTimes(1);
    const { query } = rankRequest(rankEsql);
    expect(query).toContain('TO_LOWER(`query.esql`) LIKE');
    expect(query).toContain('TO_LOWER(`query.features.id`) LIKE');
    expect(query).not.toContain('feature.type');
    expect(query).not.toContain('feature.subtype');
    expect(query).not.toContain('feature.slug');
    expect(query).not.toContain('MV_CONCAT(TO_LOWER(tags)');
  });

  it('matches tags by substring, not exact element (recall parity with DSL wildcard)', async () => {
    const { client, runEsql, rankEsql } = makeClientWithRanker();
    runEsql.mockResolvedValueOnce(latestRevisionResponse([createFeatureDoc()]));

    // Searching a partial tag token (e.g. `client`) must still surface features
    // whose tag *contains* it (e.g. `browser-client`), matching the pre-migration
    // DSL `wildcard('tags', '*client*')`. The regression was `MV_CONTAINS`, which
    // only matched a tag element exactly equal to the query.
    await client.findIndicators(SOURCE, 'client', {
      types: [KI_TYPE_FEATURE],
      searchMode: 'keyword',
    });

    const { query } = rankRequest(rankEsql);
    // Substring form: join the multivalue then apply the shared `*<query>*` pattern.
    expect(query).toContain('MV_CONCAT(TO_LOWER(tags), " ") LIKE "*client*"');
    expect(query).toContain('CASE(MV_CONCAT(TO_LOWER(tags), " ") LIKE "*client*", 1.0, 0.0)');
    // The exact-element form must be gone.
    expect(query).not.toContain('MV_CONTAINS');
  });

  it('uses double keyword scores in hybrid search', async () => {
    const { client, runEsql, rankEsql } = makeClientWithRanker();
    runEsql.mockResolvedValueOnce(latestRevisionResponse([createFeatureDoc()]));

    await client.findIndicators(SOURCE, 'checkout service', {
      types: [KI_TYPE_FEATURE],
      searchMode: 'hybrid',
    });

    const { query } = rankRequest(rankEsql);
    expect(query).toContain('FUSE RRF');
    expect(query).toContain('CASE(TO_LOWER(title) LIKE "*checkout service*", 3.0, 0.0)');
    expect(query).toContain('CASE(TO_LOWER(description) LIKE "*checkout service*", 2.0, 0.0)');
  });

  it('normalizes and thresholds semantic scores in ES|QL', async () => {
    const { client, runEsql, rankEsql } = makeClientWithRanker();
    const latest = createFeatureDoc();
    runEsql.mockResolvedValueOnce(latestRevisionResponse([latest]));

    await client.findIndicators(SOURCE, 'checkout service', {
      types: [KI_TYPE_FEATURE],
      searchMode: 'semantic',
      limit: 25,
    });

    const request = rankRequest(rankEsql);
    expect(request.query).toContain('METADATA _score, _id, _index');
    expect(request.query).toContain('MATCH(search_embedding, ?q)');
    expect(request.query).toContain(
      'EVAL label = "semantic" | FUSE LINEAR WITH {"normalizer": "minmax"}'
    );
    expect(request.query).toContain('WHERE _score >= 0.15');
    expect(request.query).toContain(
      'KEEP _id, _index, _score, label, id, `source.id`, type, @timestamp'
    );
    expect(request.query).toContain('SORT _score DESC | LIMIT 25');
    expect(request.params).toEqual([{ q: 'checkout service' }]);
    expect(request.query).toContain(revisionIdPredicate([latest]));
    expect(request.filter).toBeUndefined();
    expect(request.query).not.toMatch(/(?<!revision_)id IN/);
  });

  it('thresholds the normalized semantic branch before hybrid RRF fusion', async () => {
    const { client, runEsql, rankEsql } = makeClientWithRanker();
    runEsql.mockResolvedValueOnce(latestRevisionResponse([createFeatureDoc()]));

    await client.findIndicators(SOURCE, 'checkout service', {
      types: [KI_TYPE_FEATURE],
      searchMode: 'hybrid',
    });

    const request = rankRequest(rankEsql);
    expect(request.query).toContain('METADATA _score, _id, _index');
    const linearFuse = request.query.indexOf(
      'FUSE LINEAR GROUP BY label WITH {"normalizer": "minmax"}'
    );
    const threshold = request.query.indexOf('WHERE _score >= 0.15');
    const rrfFuse = request.query.indexOf('FUSE RRF WITH {"rank_constant": 20}');
    expect(linearFuse).toBeGreaterThan(-1);
    expect(threshold).toBeGreaterThan(linearFuse);
    expect(rrfFuse).toBeGreaterThan(threshold);
    expect(request.query.match(/EVAL label = "semantic"/g)).toHaveLength(1);
    expect(request.query.match(/KEEP _id, _index, _score/g)).toHaveLength(2);
    expect(request.query).toContain(
      'FUSE RRF WITH {"rank_constant": 20} | SORT _score DESC | KEEP id, `source.id`, type, @timestamp, _score, label'
    );
    expect(request.params).toEqual([{ q: 'checkout service' }]);
  });

  it('dedupes ranked rows to one per group and emits the phase-1 latest payload', async () => {
    const { client, runEsql, rankEsql } = makeClientWithRanker();

    const latestTs = '2026-03-01T00:00:00.000Z';
    const olderTs = '2026-01-01T00:00:00.000Z';

    // Phase 1: the authoritative latest revision for the group.
    runEsql.mockResolvedValueOnce(
      latestRevisionResponse([
        createFeatureDoc({ id: 'feat-1', '@timestamp': latestTs, title: 'authoritative-latest' }),
      ])
    );

    // Phase 2: ES|QL ranks several rows for the same group — two share the latest
    // timestamp (a tie) with different payloads, one is an older revision. The
    // result must be a single hit carrying the phase-1 payload regardless of
    // which row ranked first.
    rankEsql.mockResolvedValueOnce(
      rankedResponse([
        { id: 'feat-1', 'source.id': SOURCE, type: KI_TYPE_FEATURE, '@timestamp': latestTs },
        { id: 'feat-1', 'source.id': SOURCE, type: KI_TYPE_FEATURE, '@timestamp': latestTs },
        { id: 'feat-1', 'source.id': SOURCE, type: KI_TYPE_FEATURE, '@timestamp': olderTs },
      ])
    );

    const { hits } = await client.findIndicators(SOURCE, 'checkout', {
      types: [KI_TYPE_FEATURE],
      searchMode: 'hybrid',
    });

    expect(hits).toHaveLength(1);
    expect(hits[0].type).toBe('feature');
    expect(hits[0].type === 'feature' && hits[0].feature.title).toBe('authoritative-latest');
  });

  it('drops a group whose latest revision did not match the query', async () => {
    const { client, runEsql, rankEsql } = makeClientWithRanker();

    // Phase 1 latest is newer than any matching ranked row below.
    runEsql.mockResolvedValueOnce(
      latestRevisionResponse([
        createFeatureDoc({ id: 'feat-1', '@timestamp': '2026-03-01T00:00:00.000Z' }),
      ])
    );

    // Only a stale revision matched the query — the group must not resurface.
    rankEsql.mockResolvedValueOnce(
      rankedResponse([
        {
          id: 'feat-1',
          'source.id': SOURCE,
          type: KI_TYPE_FEATURE,
          '@timestamp': '2026-01-01T00:00:00.000Z',
        },
      ])
    );

    const { hits } = await client.findIndicators(SOURCE, 'checkout', {
      types: [KI_TYPE_FEATURE],
      searchMode: 'semantic',
    });

    expect(hits).toHaveLength(0);
  });

  it('falls back from auto-resolved hybrid to keyword when semantic search fails', async () => {
    const { client, runEsql, rankEsql, logger } = makeClientWithRanker();
    const latest = createFeatureDoc();
    runEsql.mockResolvedValue(latestRevisionResponse([latest]));
    rankEsql
      .mockRejectedValueOnce(new Error('inference endpoint unavailable'))
      .mockResolvedValueOnce(rankedResponse([latest]));

    const { hits } = await client.findIndicators(SOURCE, 'checkout', {
      types: [KI_TYPE_FEATURE],
    });

    expect(rankEsql).toHaveBeenCalledTimes(2);
    expect(rankRequest(rankEsql).query).toContain('FUSE RRF');
    const fallbackQuery = (
      rankEsql.mock.calls[1][0].query as { toRequest: () => { query: string } }
    ).toRequest().query;
    expect(fallbackQuery).not.toContain('FUSE');
    expect(hits).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('falling back to keyword'));
  });

  it('propagates failures for an explicitly requested hybrid search', async () => {
    const { client, runEsql, rankEsql } = makeClientWithRanker();
    runEsql.mockResolvedValueOnce(latestRevisionResponse([createFeatureDoc()]));
    rankEsql.mockRejectedValueOnce(new Error('inference endpoint unavailable'));

    await expect(
      client.findIndicators(SOURCE, 'checkout', {
        types: [KI_TYPE_FEATURE],
        searchMode: 'hybrid',
      })
    ).rejects.toThrow('inference endpoint unavailable');
    expect(rankEsql).toHaveBeenCalledTimes(1);
  });

  describe('minmax tie fallback', () => {
    it('retries without the threshold when a keyword hit masks a tied semantic branch', async () => {
      const { client, runEsql, rankEsql } = makeClientWithRanker();
      const semanticOnly = createFeatureDoc({ id: 'feat-semantic' });
      const keywordOnly = createFeatureDoc({ id: 'feat-keyword' });
      runEsql.mockResolvedValue(latestRevisionResponse([semanticOnly, keywordOnly]));
      rankEsql
        .mockResolvedValueOnce(rankedResponse([{ ...keywordOnly, label: null }]))
        .mockResolvedValueOnce(rankedResponse([semanticOnly, { ...keywordOnly, label: null }]));

      const { hits } = await client.findIndicators(SOURCE, 'checkout', {
        types: [KI_TYPE_FEATURE],
        searchMode: 'hybrid',
      });

      expect(rankEsql).toHaveBeenCalledTimes(2);
      expect(rankRequest(rankEsql, 0).query).toContain('WHERE _score >= 0.15');
      const retryRequest = rankRequest(rankEsql, 1);
      const retryQuery = retryRequest.query;
      expect(retryQuery).toContain('WHERE _score >= 0 ');
      expect(retryQuery).not.toContain('0.15');
      expect(retryQuery).toContain(revisionIdPredicate([semanticOnly, keywordOnly]));
      expect(retryRequest.filter).toBeUndefined();
      expect(hits.map((hit) => hit.type === 'feature' && hit.feature.uuid)).toEqual([
        'feat-semantic',
        'feat-keyword',
      ]);
    });

    it('does not retry when the fused page has a semantic-labeled row', async () => {
      const { client, runEsql, rankEsql } = makeClientWithRanker();
      const semantic = createFeatureDoc({ id: 'feat-semantic' });
      const keywordOnly = createFeatureDoc({ id: 'feat-keyword' });
      runEsql.mockResolvedValue(latestRevisionResponse([semantic, keywordOnly]));
      rankEsql.mockResolvedValueOnce(rankedResponse([{ ...keywordOnly, label: null }, semantic]));

      await client.findIndicators(SOURCE, 'checkout', {
        types: [KI_TYPE_FEATURE],
        searchMode: 'hybrid',
      });

      expect(rankEsql).toHaveBeenCalledTimes(1);
    });

    it('widens only the fused hybrid page to two rows for limit 1 and trims the result', async () => {
      const { client, runEsql, rankEsql } = makeClientWithRanker();
      const semantic = createFeatureDoc({ id: 'feat-semantic' });
      const keywordOnly = createFeatureDoc({ id: 'feat-keyword' });
      runEsql.mockResolvedValue(latestRevisionResponse([semantic, keywordOnly]));
      rankEsql.mockResolvedValueOnce(rankedResponse([{ ...keywordOnly, label: null }, semantic]));

      const { hits } = await client.findIndicators(SOURCE, 'checkout', {
        types: [KI_TYPE_FEATURE],
        searchMode: 'hybrid',
        limit: 1,
      });

      expect(rankEsql).toHaveBeenCalledTimes(1);
      const { query } = rankRequest(rankEsql);
      expect(query.match(/\| LIMIT 1\b/g)).toHaveLength(3);
      expect(query).toMatch(/FUSE RRF.*\| LIMIT 2$/);
      expect(hits.map((hit) => hit.type === 'feature' && hit.feature.uuid)).toEqual([
        'feat-keyword',
      ]);
    });

    it('never retries in keyword mode', async () => {
      const { client, runEsql, rankEsql } = makeClientWithRanker();
      runEsql.mockResolvedValue(latestRevisionResponse([createFeatureDoc()]));
      rankEsql.mockResolvedValueOnce({ columns: [], values: [] });

      await client.findIndicators(SOURCE, 'checkout', {
        types: [KI_TYPE_FEATURE],
        searchMode: 'keyword',
      });

      expect(rankEsql).toHaveBeenCalledTimes(1);
    });
  });
});

function createQueryDoc(
  overrides: Partial<StoredQueryKnowledgeIndicator> = {}
): StoredQueryKnowledgeIndicator {
  const doc = {
    '@timestamp': '2026-01-01T00:00:00.000Z',
    id: 'query-1',
    type: KI_TYPE_QUERY,
    'source.id': SOURCE,
    title: 'Error query',
    description: 'desc',
    query: {
      esql: 'FROM logs-app | WHERE error == true',
      query_type: 'match' as const,
      rule_backed: false,
      rule_id: 'rule-abc',
    },
    ...overrides,
  };
  return { revision_id: revisionIdOf(doc), ...doc };
}

describe('KnowledgeIndicatorClient.keepAlivePersistentIndicators', () => {
  const LAST_REFRESHED_BEFORE = '2026-06-01T00:00:00.000Z';

  it('re-emits durable features with a fresh @timestamp and no expires_at', async () => {
    const { client, create, runEsql } = makeClient();
    const durableFeature = createFeatureDoc();
    runEsql.mockResolvedValueOnce({ hits: [durableFeature] });

    const result = await client.keepAlivePersistentIndicators(SOURCE, {
      lastRefreshedBefore: LAST_REFRESHED_BEFORE,
    });

    expect(result).toEqual({ refreshed: 1 });
    expect(create).toHaveBeenCalledTimes(1);
    const [{ documents }] = create.mock.calls[0];
    expect(documents).toHaveLength(1);
    const written = documents[0] as StoredFeatureKnowledgeIndicator;
    expect(written.id).toBe(durableFeature.id);
    expect(written.type).toBe(KI_TYPE_FEATURE);
    expect(written.expires_at).toBeUndefined();
    expect(written['@timestamp']).not.toBe(durableFeature['@timestamp']);
    expect(written.feature).toEqual(durableFeature.feature);
  });

  it('preserves excluded marker on durable excluded features', async () => {
    const { client, create, runEsql } = makeClient();
    const durableExcluded = createFeatureDoc({ excluded: true });
    runEsql.mockResolvedValueOnce({ hits: [durableExcluded] });

    await client.keepAlivePersistentIndicators(SOURCE, {
      lastRefreshedBefore: LAST_REFRESHED_BEFORE,
    });

    const [{ documents }] = create.mock.calls[0];
    const written = documents[0] as StoredFeatureKnowledgeIndicator;
    expect(written.excluded).toBe(true);
    expect(written.expires_at).toBeUndefined();
  });

  it('keeps alive an excluded managed feature, preserving excluded and rolling expires_at forward with @timestamp', async () => {
    const { client, create, runEsql } = makeClient();
    const managedExpiresAt = '2026-07-01T00:00:00.000Z';
    const excludedManaged = createFeatureDoc({ excluded: true, expires_at: managedExpiresAt });
    runEsql.mockResolvedValueOnce({ hits: [excludedManaged] });

    const result = await client.keepAlivePersistentIndicators(SOURCE, {
      lastRefreshedBefore: LAST_REFRESHED_BEFORE,
    });

    expect(result).toEqual({ refreshed: 1 });
    const [{ documents }] = create.mock.calls[0];
    const written = documents[0] as StoredFeatureKnowledgeIndicator;
    expect(written.excluded).toBe(true);
    expect(written['@timestamp']).not.toBe(excludedManaged['@timestamp']);
    // expires_at is TTL-bearing, so it rolls forward with the refreshed
    // @timestamp rather than preserving the now-stale original value.
    const { expires_at: rolledExpiresAt } = written;
    expect(rolledExpiresAt).toBeDefined();
    expect(rolledExpiresAt).not.toBe(managedExpiresAt);
    const ttlMs =
      new Date(rolledExpiresAt ?? 0).getTime() - new Date(written['@timestamp']).getTime();
    expect(ttlMs).toBeCloseTo(30 * 24 * 60 * 60 * 1000, -4);
  });

  it('re-emits durable queries with a fresh @timestamp, no expires_at, and preserves rule_backed/rule_id', async () => {
    const { client, create, runEsql } = makeClient();
    const durableQuery = createQueryDoc({
      query: {
        esql: 'FROM logs-app | WHERE error == true',
        query_type: 'match',
        category: 'error',
        rule_backed: true,
        rule_id: 'rule-xyz',
      },
    });
    runEsql.mockResolvedValueOnce({ hits: [durableQuery] });

    const result = await client.keepAlivePersistentIndicators(SOURCE, {
      lastRefreshedBefore: LAST_REFRESHED_BEFORE,
    });

    expect(result).toEqual({ refreshed: 1 });
    const [{ documents }] = create.mock.calls[0];
    expect(documents).toHaveLength(1);
    const written = documents[0] as StoredQueryKnowledgeIndicator;
    expect(written.id).toBe(durableQuery.id);
    expect(written.type).toBe(KI_TYPE_QUERY);
    expect(written.expires_at).toBeUndefined();
    expect(written['@timestamp']).not.toBe(durableQuery['@timestamp']);
    expect(written.query.rule_backed).toBe(true);
    expect(written.query.rule_id).toBe('rule-xyz');
    expect(written.query.category).toBe('error');
  });

  it('is a no-op when fetchLatestRevisions returns nothing', async () => {
    const { client, create, runEsql } = makeClient();
    runEsql.mockResolvedValueOnce({ hits: [] });

    const result = await client.keepAlivePersistentIndicators(SOURCE, {
      lastRefreshedBefore: LAST_REFRESHED_BEFORE,
    });

    expect(result).toEqual({ refreshed: 0 });
    expect(create).not.toHaveBeenCalled();
  });

  it('includes the durable-or-excluded predicate and olderThan in the postGrouping WHERE passed to ES|QL', async () => {
    const { client, runEsql } = makeClient();
    runEsql.mockResolvedValueOnce({ hits: [] });

    await client.keepAlivePersistentIndicators(SOURCE, {
      lastRefreshedBefore: LAST_REFRESHED_BEFORE,
    });

    expect(runEsql).toHaveBeenCalledTimes(1);
    const query = runEsql.mock.calls[0][1] as { print: () => string };
    const printed = query.print();
    expect(printed).toContain('expires_at IS NULL');
    expect(printed).toMatch(/excluded ==/i);
    expect(printed).toContain(LAST_REFRESHED_BEFORE);
  });
});
