/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { getRuleMock } from '../../../../routes/__mocks__/request_responses';
import { getQueryRuleParams } from '../../../../rule_schema/mocks';
import type { RuleAlertType } from '../../../../rule_schema';
import { buildRuleSearchDocument, RULE_SEARCH_FORMAT_VERSION } from './rule_search_document';
import { ruleSearchDocumentId } from './rule_search_index';
import type { ReadRules, WalkChunk } from './rule_search_sync';
import { SYNC_CHUNK_SIZE, syncRuleChunk, syncRuleSearchWalk, walkRules } from './rule_search_sync';

const SPACE_ID = 'space-a';
const T0 = Date.parse('2026-12-01T00:00:00.000Z');

const buildRule = (index: number, updatedAtMs: number, name = `Rule ${index}`): RuleAlertType =>
  getRuleMock(getQueryRuleParams({ ruleId: `rule-${index}` }), {
    id: `id-${index}`,
    name,
    updatedAt: new Date(updatedAtMs),
  });

const buildRules = (times: number[]): RuleAlertType[] => times.map((time, i) => buildRule(i, time));

const createMemoryReader = (rules: RuleAlertType[]) => {
  const queries: Array<Parameters<ReadRules>[0]> = [];
  const readRules: ReadRules = async (query, perPage) => {
    queries.push(query);
    const time = (rule: RuleAlertType) => rule.updatedAt.getTime();
    const matching = rules
      .filter((rule) => {
        if (query.at) {
          return time(rule) === Date.parse(query.at);
        }
        if (query.from) {
          const from = Date.parse(query.from.updatedAt);
          return query.from.exclusive ? time(rule) > from : time(rule) >= from;
        }
        return true;
      })
      .sort((a, b) => time(a) - time(b));
    const page = matching.slice(0, perPage);
    const last = page[page.length - 1];
    return {
      rules: page,
      failed: [],
      total: matching.length,
      lastUpdatedAt: last ? last.updatedAt.toISOString() : undefined,
    };
  };
  return { readRules, queries };
};

const collect = async (readRules: ReadRules): Promise<WalkChunk[]> => {
  const chunks: WalkChunk[] = [];
  for await (const walkChunk of walkRules(readRules)) {
    chunks.push(walkChunk);
  }
  return chunks;
};

const idsOf = (chunks: WalkChunk[]) =>
  new Set(chunks.flatMap(({ rules }) => rules.map(({ id }) => id)));

const createEsClient = (documents: Record<string, object> = {}) => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.mget.mockImplementation(async (request) => ({
    docs: ((request?.ids ?? []) as string[]).map((id) =>
      documents[id]
        ? { _index: 'i', _id: id, found: true, _source: documents[id] }
        : { _index: 'i', _id: id, found: false }
    ),
  }));
  esClient.bulk.mockImplementation(bulkOk);
  return esClient;
};

const bulkOk = async ({ operations }: { operations?: unknown[] }) => ({
  errors: false,
  took: 1,
  items: (operations as object[])
    .filter((operation) => 'index' in operation || 'update' in operation)
    .map(() => ({ index: { _index: 'i', _id: 'x', status: 200 } })),
});

describe('walkRules', () => {
  it('reads each rule when a group of rules with one time crosses a chunk boundary', async () => {
    // 150 rules with their own time, then 100 rules with one time: the first chunk ends inside the group.
    const times = [
      ...Array.from({ length: 150 }, (_, i) => T0 + i),
      ...Array.from({ length: 100 }, () => T0 + 1_000),
    ];
    const { readRules, queries } = createMemoryReader(buildRules(times));

    const chunks = await collect(readRules);

    expect(idsOf(chunks).size).toBe(250);
    expect(queries[1]).toEqual({ from: { updatedAt: new Date(T0 + 1_000).toISOString() } });
    expect(chunks[chunks.length - 1].next).toBeUndefined();
  });

  it('reads a group larger than a chunk in one request, then continues after its time', async () => {
    const times = [
      ...Array.from({ length: 300 }, () => T0),
      ...Array.from({ length: 10 }, (_, i) => T0 + 1 + i),
    ];
    const { readRules, queries } = createMemoryReader(buildRules(times));

    const chunks = await collect(readRules);

    expect(idsOf(chunks).size).toBe(310);
    expect(chunks[0].rules).toHaveLength(300);
    expect(queries[1]).toEqual({ at: new Date(T0).toISOString() });
    expect(queries[2]).toEqual({
      from: { updatedAt: new Date(T0).toISOString(), exclusive: true },
    });
  });
});

describe('syncRuleSearchWalk', () => {
  it('stops at the deadline and the next walk continues from the returned position', async () => {
    const times = Array.from({ length: SYNC_CHUNK_SIZE * 2 + 50 }, (_, i) => T0 + i);
    const { readRules } = createMemoryReader(buildRules(times));
    const esClient = createEsClient();
    const signal = new AbortController().signal;

    const first = await syncRuleSearchWalk({
      esClient,
      spaceId: SPACE_ID,
      readRules,
      deadline: 0,
      signal,
    });
    expect(first.counts.read).toBe(SYNC_CHUNK_SIZE);
    expect(first.position).toEqual({ updatedAt: new Date(T0 + SYNC_CHUNK_SIZE - 1).toISOString() });

    const second = await syncRuleSearchWalk({
      esClient,
      spaceId: SPACE_ID,
      readRules,
      start: first.position,
      deadline: Date.now() + 60_000,
      signal,
    });
    expect(second.position).toBeUndefined();
    // Each chunk starts at the time of the last rule of the previous chunk, so 2 rules are read again.
    expect(second.counts.read).toBe(SYNC_CHUNK_SIZE + 50 + 2);
  });

  it('stops before the chunk with a model error, and does not put its rules in the failed list', async () => {
    const times = Array.from({ length: SYNC_CHUNK_SIZE + 10 }, (_, i) => T0 + i);
    const { readRules } = createMemoryReader(buildRules(times));
    const esClient = createEsClient();
    esClient.bulk.mockImplementation(async (request) => {
      const operations = request.operations as Array<{ rule_uuid?: string }>;
      if (!operations.some(({ rule_uuid: id }) => id === `id-${SYNC_CHUNK_SIZE + 5}`)) {
        return bulkOk(request);
      }
      return {
        errors: true,
        took: 1,
        items: operations
          .filter((operation) => !('rule_uuid' in operation))
          .map(() => ({
            index: {
              _index: 'i',
              _id: 'x',
              status: 429,
              error: { type: 'inference_exception', reason: 'rate limit' },
            },
          })),
      };
    });

    const result = await syncRuleSearchWalk({
      esClient,
      spaceId: SPACE_ID,
      readRules,
      deadline: Date.now() + 60_000,
      signal: new AbortController().signal,
    });

    expect(result.error?.message).toContain('rate limit');
    expect(result.position).toEqual({
      updatedAt: new Date(T0 + SYNC_CHUNK_SIZE - 1).toISOString(),
    });
    expect(result.failed).toEqual([]);
    expect(result.counts.read).toBe(SYNC_CHUNK_SIZE);
  });

  it('stops at the last good chunk when a write fails', async () => {
    const times = Array.from({ length: SYNC_CHUNK_SIZE + 10 }, (_, i) => T0 + i);
    const { readRules } = createMemoryReader(buildRules(times));
    const esClient = createEsClient();
    esClient.mget.mockRejectedValueOnce(new Error('model unavailable'));

    const result = await syncRuleSearchWalk({
      esClient,
      spaceId: SPACE_ID,
      readRules,
      deadline: Date.now() + 60_000,
      signal: new AbortController().signal,
    });

    expect(result.error?.message).toBe('model unavailable');
    expect(result.position).toBeUndefined();
    expect(result.counts.read).toBe(0);
  });
});

describe('syncRuleChunk', () => {
  const signal = new AbortController().signal;

  it('skips a rule whose document has the same time and format version', async () => {
    const rule = buildRule(1, T0);
    const esClient = createEsClient({
      [ruleSearchDocumentId(SPACE_ID, rule.id)]: buildRuleSearchDocument(SPACE_ID, rule),
    });

    const { counts } = await syncRuleChunk({ esClient, spaceId: SPACE_ID, rules: [rule], signal });

    expect(counts).toMatchObject({ read: 1, skipped: 1, timeUpdated: 0, written: 0 });
    expect(esClient.bulk).not.toHaveBeenCalled();
  });

  it('writes only the time when the text is the same, and indexes a changed text', async () => {
    const sameText = buildRule(1, T0 + 5);
    const changedText = buildRule(2, T0 + 5, 'New name');
    const esClient = createEsClient({
      [ruleSearchDocumentId(SPACE_ID, sameText.id)]: buildRuleSearchDocument(
        SPACE_ID,
        buildRule(1, T0)
      ),
      [ruleSearchDocumentId(SPACE_ID, changedText.id)]: buildRuleSearchDocument(
        SPACE_ID,
        buildRule(2, T0)
      ),
    });

    const { counts } = await syncRuleChunk({
      esClient,
      spaceId: SPACE_ID,
      rules: [sameText, changedText],
      signal,
    });

    expect(counts).toMatchObject({
      read: 2,
      skipped: 0,
      timeUpdated: 1,
      written: 1,
      modelCalls: 1,
    });
    const [[timeWrite], [indexWrite]] = esClient.bulk.mock.calls;
    expect(timeWrite.operations).toEqual([
      { update: { _id: ruleSearchDocumentId(SPACE_ID, sameText.id) } },
      {
        doc: {
          source_updated_at: new Date(T0 + 5).toISOString(),
          format_version: RULE_SEARCH_FORMAT_VERSION,
        },
      },
    ]);
    expect(indexWrite.operations?.[1]).toMatchObject({
      rule_uuid: changedText.id,
      text: expect.stringContaining('New name'),
    });
  });

  it('puts a rule with a failed write in the failed list', async () => {
    const rule = buildRule(1, T0);
    const esClient = createEsClient();
    esClient.bulk.mockResolvedValueOnce({
      errors: true,
      took: 1,
      items: [
        { index: { _index: 'i', _id: 'x', status: 400, error: { type: 'x', reason: 'bad' } } },
      ],
    });

    const { counts, failed } = await syncRuleChunk({
      esClient,
      spaceId: SPACE_ID,
      rules: [rule],
      signal,
    });

    expect(counts.written).toBe(0);
    expect(failed).toEqual([{ id: rule.id, error: 'bad' }]);
  });
});
