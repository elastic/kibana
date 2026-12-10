/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { TransportResult } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { getEsqlColumnSchema } from '@kbn/ai-tools';
import type { SourceCandidate } from './classify_sources';
import { canOnboard, selectSupportedCandidates } from './select_supported_candidates';

jest.mock('@kbn/ai-tools', () => ({
  ...jest.requireActual('@kbn/ai-tools'),
  getEsqlColumnSchema: jest.fn(),
}));

const getEsqlColumnSchemaMock = jest.mocked(getEsqlColumnSchema);

const TIMESTAMP_COLUMN = { name: '@timestamp', type: 'date' };
const WINDOW = {
  start: Date.parse('2026-01-01T00:00:00.000Z'),
  end: Date.parse('2026-01-02T00:00:00.000Z'),
};
const MISSING_TIMESTAMP_REASON =
  'Cannot sample [view-invalid]: The query must return a [@timestamp] column. Nightshift reads every source over time windows on it.';

const makeCandidate = (sourceId: string): SourceCandidate => ({
  sourceId,
  sourceSlug: `${sourceId}-slug`,
  sourceType: 'logs',
  lastCompletedAt: null,
});

const makeResponseError = (statusCode: number, type: string, reason: string) =>
  new errors.ResponseError({
    statusCode,
    headers: {},
    warnings: [],
    meta: {} as unknown as TransportResult['meta'],
    body: { error: { type, reason, root_cause: [{ type, reason }] } },
  } as TransportResult);

const ids = (candidates: SourceCandidate[]) => candidates.map(({ sourceId }) => sourceId);

const mockColumnsByView = (
  columnsByView: Record<string, Array<{ name: string; type: string }> | Error>
) => {
  getEsqlColumnSchemaMock.mockImplementation(async ({ index, fields }) => {
    const columns = columnsByView[index as string];
    if (columns instanceof Error) {
      throw columns;
    }
    return fields ? columns.filter(({ name }) => fields.includes(name)) : columns;
  });
};

const esClient = elasticsearchServiceMock.createElasticsearchClient();

const select = (
  sourceIds: string[],
  availableSlots: number,
  { countResponse = { values: [[1]] } }: { countResponse?: object } = {}
) => {
  esClient.esql.query.mockResolvedValue(countResponse as never);

  return selectSupportedCandidates({
    candidates: sourceIds.map(makeCandidate),
    availableSlots,
    viewNames: new Map(sourceIds.map((id) => [id, `view-${id}`])),
    window: WINDOW,
    esClient,
    logger: loggingSystemMock.createLogger(),
  });
};

describe('selectSupportedCandidates', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('gives the slot of a source without @timestamp to the next candidate', async () => {
    mockColumnsByView({
      'view-invalid': [{ name: 'message', type: 'text' }],
      'view-a': [TIMESTAMP_COLUMN],
      'view-b': [TIMESTAMP_COLUMN],
      'view-c': [TIMESTAMP_COLUMN],
    });

    const { toSchedule, skipped, unsupported } = await select(['invalid', 'a', 'b', 'c'], 2);

    expect(ids(toSchedule)).toEqual(['a', 'b']);
    expect(ids(skipped)).toEqual(['c']);
    expect(unsupported).toEqual([
      {
        sourceId: 'invalid',
        sourceSlug: 'invalid-slug',
        code: 'invalid_timestamp',
        reason: MISSING_TIMESTAMP_REASON,
      },
    ]);
    expect(getEsqlColumnSchemaMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ index: 'view-c' })
    );
  });

  it('rejects a source whose query Elasticsearch refuses to plan', async () => {
    mockColumnsByView({
      'view-broken': makeResponseError(
        400,
        'verification_exception',
        'Unknown column [gone_field]'
      ),
    });

    const { toSchedule, unsupported } = await select(['broken'], 5);

    expect(toSchedule).toEqual([]);
    expect(unsupported).toEqual([
      expect.objectContaining({
        reason:
          'Elasticsearch rejects the query behind [view-broken]: verification_exception\n\tRoot causes:\n\t\tverification_exception: Unknown column [gone_field]',
      }),
    ]);
  });

  it('rejects a source whose index does not exist', async () => {
    mockColumnsByView({
      'view-gone': makeResponseError(400, 'verification_exception', 'Unknown index [gone]'),
    });

    const { unsupported } = await select(['gone'], 1);

    expect(unsupported).toEqual([
      expect.objectContaining({
        code: 'index_not_found',
        reason: 'An index behind [view-gone] does not exist.',
      }),
    ]);
  });

  it('rejects a source with no documents yet', async () => {
    mockColumnsByView({ 'view-pending': [] });

    const { toSchedule, unsupported } = await select(['pending'], 1, {
      countResponse: { values: [[0]] },
    });

    expect(toSchedule).toEqual([]);
    expect(unsupported).toEqual([
      {
        sourceId: 'pending',
        sourceSlug: 'pending-slug',
        code: 'no_documents',
        reason: 'There are no documents behind [view-pending] yet.',
      },
    ]);
  });

  it('rejects on its timestamp a source that holds documents but maps no field', async () => {
    mockColumnsByView({ 'view-invalid': [] });

    const { unsupported } = await select(['invalid'], 1);

    expect(unsupported).toEqual([
      expect.objectContaining({ code: 'invalid_timestamp', reason: MISSING_TIMESTAMP_REASON }),
    ]);
  });

  it('rejects a source with no documents in the sampling window', async () => {
    mockColumnsByView({ 'view-quiet': [TIMESTAMP_COLUMN] });

    const { toSchedule, unsupported } = await select(['quiet'], 1, {
      countResponse: { values: [[0]] },
    });

    expect(toSchedule).toEqual([]);
    expect(unsupported).toEqual([
      {
        sourceId: 'quiet',
        sourceSlug: 'quiet-slug',
        code: 'no_recent_documents',
        reason: 'There are no documents behind [view-quiet] in the sampling window.',
      },
    ]);
    expect(esClient.esql.query).toHaveBeenCalledWith(
      {
        query:
          'FROM view-quiet | WHERE @timestamp >= "2026-01-01T00:00:00.000Z" AND @timestamp <= "2026-01-02T00:00:00.000Z" | LIMIT 1 | STATS total = COUNT(*)',
      },
      expect.anything()
    );
  });

  it('skips the window check for a run without a window', async () => {
    mockColumnsByView({ 'view-quiet': [TIMESTAMP_COLUMN] });
    esClient.esql.query.mockResolvedValue({ values: [[0]] } as never);

    await expect(
      canOnboard({ index: 'view-quiet', esClient, logger: loggingSystemMock.createLogger() })
    ).resolves.toEqual({ canOnboard: true });
  });

  it('keeps a source no cluster answered for', async () => {
    mockColumnsByView({ 'view-remote': [] });

    const { toSchedule, unsupported } = await select(['remote'], 1, {
      countResponse: { values: [] },
    });

    expect(ids(toSchedule)).toEqual(['remote']);
    expect(unsupported).toEqual([]);
  });

  it('keeps a source whose probe cannot answer', async () => {
    mockColumnsByView({
      'view-slow': new Error('Request timed out'),
      'view-down': makeResponseError(503, 'unavailable_shards_exception', 'no shard available'),
    });

    const { toSchedule } = await select(['slow', 'down'], 5);

    expect(ids(toSchedule)).toEqual(['slow', 'down']);
  });

  it('rejects a fractional slot count instead of looping without progress', async () => {
    await expect(select(['a'], 0.5)).rejects.toThrow(
      'availableSlots must be a non-negative integer'
    );
    expect(getEsqlColumnSchemaMock).not.toHaveBeenCalled();
  });

  it('bounds concurrent probes independently of the available slot count', async () => {
    let activeProbes = 0;
    let maxActiveProbes = 0;
    getEsqlColumnSchemaMock.mockImplementation(async () => {
      activeProbes++;
      maxActiveProbes = Math.max(maxActiveProbes, activeProbes);
      await Promise.resolve();
      activeProbes--;
      return [TIMESTAMP_COLUMN];
    });

    const sourceIds = Array.from({ length: 12 }, (_, index) => `source-${index}`);
    const { toSchedule } = await select(sourceIds, sourceIds.length);

    expect(ids(toSchedule)).toEqual(sourceIds);
    expect(maxActiveProbes).toBe(5);
  });

  it('leaves the candidates it had no time to probe for a later cycle', async () => {
    mockColumnsByView({ 'view-first': [], 'view-late': [TIMESTAMP_COLUMN] });
    const dateNow = jest.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValueOnce(0);
    dateNow.mockReturnValue(60_000);

    const { toSchedule, skipped } = await select(['first', 'late'], 1, {
      countResponse: { values: [[0]] },
    });
    dateNow.mockRestore();

    expect(toSchedule).toEqual([]);
    expect(ids(skipped)).toEqual(['late']);
  });

  it('fails when a candidate has no corresponding view name', async () => {
    await expect(
      selectSupportedCandidates({
        candidates: [makeCandidate('orphan')],
        availableSlots: 1,
        viewNames: new Map(),
        window: WINDOW,
        esClient,
        logger: loggingSystemMock.createLogger(),
      })
    ).rejects.toThrow('Missing view name for source [orphan]');
    expect(getEsqlColumnSchemaMock).not.toHaveBeenCalled();
  });
});
