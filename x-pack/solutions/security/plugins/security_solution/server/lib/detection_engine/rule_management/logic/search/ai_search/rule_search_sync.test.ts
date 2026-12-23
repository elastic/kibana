/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BulkRequest, BulkResponse } from '@elastic/elasticsearch/lib/api/types';
import { rulesClientMock } from '@kbn/alerting-plugin/server/rules_client.mock';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import {
  getFindResultWithMultiHits,
  getRuleMock,
} from '../../../../routes/__mocks__/request_responses';
import { getQueryRuleParams } from '../../../../rule_schema/mocks';
import type { RuleAlertType } from '../../../../rule_schema';
import { buildRuleSearchDocument, RULE_SEARCH_FORMAT_VERSION } from './rule_search_document';
import { ruleSearchDocumentId } from './rule_search_index';
import type { RuleSearchRuleDocument } from './rule_search_index';
import {
  createRulesReader,
  SYNC_CHUNK_SIZE,
  syncRuleChunk,
  syncRuleSearchWalk,
  walkRules,
} from './rule_search_sync';

const SPACE_ID = 'space-a';
const request = { spaceId: SPACE_ID, signal: new AbortController().signal };
const T0 = Date.parse('2026-12-01T00:00:00.000Z');

const buildRule = (index: number, time = T0 + index, name = `Rule ${index}`): RuleAlertType =>
  getRuleMock(getQueryRuleParams({ ruleId: `rule-${index}` }), {
    id: `id-${index}`,
    name,
    updatedAt: new Date(time),
  });

const buildRules = (count: number) => Array.from({ length: count }, (_, i) => buildRule(i));

const createReader = (...pages: RuleAlertType[][]) => {
  const client = rulesClientMock.create();
  for (const data of pages) {
    client.find.mockResolvedValueOnce({
      ...getFindResultWithMultiHits({ data }),
      searchAfter: [data[data.length - 1].updatedAt.getTime()],
    });
  }
  return { readRules: createRulesReader(client), find: client.find };
};

const createEsClient = (...documents: RuleSearchRuleDocument[]) => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const byId = new Map(
    documents.map((doc) => [ruleSearchDocumentId(doc.space_id, doc.rule_uuid), doc])
  );
  esClient.mget.mockImplementation(async (params) => ({
    docs: (params?.ids as string[]).map((_id) => ({
      _index: 'i',
      _id,
      found: byId.has(_id),
      _source: byId.get(_id),
    })),
  }));
  esClient.bulk.mockImplementation(bulkOk);
  return esClient;
};

const bulkOk = async ({ operations = [] }: BulkRequest): Promise<BulkResponse> => ({
  errors: false,
  took: 1,
  items: Array.from({ length: operations.length / 2 }, () => ({
    index: { _index: 'i', _id: 'x', status: 200 },
  })),
});

const bulkError = (
  status: number,
  type: string,
  reason: string,
  action: 'index' | 'update' = 'index'
): BulkResponse => ({
  errors: true,
  took: 1,
  items: [{ [action]: { _index: 'i', status, error: { type, reason } } }],
});

describe('createRulesReader', () => {
  it('keeps the sort time when the rules client fails to transform the last rule', async () => {
    const rulesClient = rulesClientMock.create();
    rulesClient.find.mockResolvedValue({
      page: 1,
      perPage: 1,
      total: 1,
      data: [],
      errors: [{ rule: { id: 'id-1' }, message: 'invalid rule' }],
      searchAfter: [T0],
    });

    const page = await createRulesReader(rulesClient)(undefined, 1);

    expect(rulesClient.find).toHaveBeenCalledWith(
      expect.objectContaining({ allowPartialResults: true })
    );
    expect(page.failed).toEqual([{ id: 'id-1', error: 'invalid rule' }]);
    expect(page.lastUpdatedAt).toBe(new Date(T0).toISOString());
  });
});

describe('walkRules', () => {
  it('reads each rule when a group with one timestamp crosses a chunk boundary', async () => {
    const rules = Array.from({ length: 250 }, (_, i) =>
      buildRule(i, i < 150 ? T0 + i : T0 + 1_000)
    );
    const { readRules, find } = createReader(rules.slice(0, SYNC_CHUNK_SIZE), rules.slice(150));

    const chunks = await Array.fromAsync(walkRules(readRules));

    expect(find.mock.calls[0][0]?.options).toMatchObject({
      perPage: 200,
      sortField: 'updatedAt',
      sortOrder: 'asc',
    });
    expect(find.mock.calls[1][0]?.options?.filter).toContain(
      `alert.attributes.updatedAt >= "${new Date(T0 + 1_000).toISOString()}"`
    );
    expect(new Set(chunks.flatMap(({ rules: page }) => page.map(({ id }) => id))).size).toBe(250);
    expect(chunks[1].next).toBeUndefined();
  });

  it('reads a group larger than a chunk in one request, then continues after its time', async () => {
    const group = Array.from({ length: 300 }, (_, i) => buildRule(i, T0));
    const rest = Array.from({ length: 10 }, (_, i) => buildRule(300 + i));
    const { readRules, find } = createReader(group.slice(0, SYNC_CHUNK_SIZE), group, rest);
    const time = new Date(T0).toISOString();

    const chunks = await Array.fromAsync(walkRules(readRules));

    expect(find.mock.calls[1][0]?.options?.perPage).toBe(10_000);
    expect(chunks[0].rules).toEqual(group);
    expect(chunks[1].rules).toEqual(rest);
    expect(find.mock.calls[1][0]?.options?.filter).toContain(
      `alert.attributes.updatedAt >= "${time}" and alert.attributes.updatedAt <= "${time}"`
    );
    expect(find.mock.calls[2][0]?.options?.filter).toContain(
      `alert.attributes.updatedAt > "${time}"`
    );
  });
});

describe('syncRuleSearchWalk', () => {
  const setup = (...pages: RuleAlertType[][]) => ({
    ...request,
    esClient: createEsClient(),
    ...createReader(...pages),
    deadline: Infinity,
  });

  it('stops at the deadline and the next walk continues from the returned position', async () => {
    const rules = buildRules(450);
    // Each new page includes the last timestamp of the previous page.
    const options = setup(rules.slice(0, 200), rules.slice(199, 399), rules.slice(398));

    const first = await syncRuleSearchWalk({ ...options, deadline: 0 });
    expect(first.counts.read).toBe(200);
    expect(first.position).toEqual({ updatedAt: rules[199].updatedAt.toISOString() });

    const second = await syncRuleSearchWalk({ ...options, start: first.position });
    expect(options.find.mock.calls[1][0]?.options?.filter).toContain(
      `alert.attributes.updatedAt >= "${rules[199].updatedAt.toISOString()}"`
    );
    expect(second.position).toBeUndefined();
    expect(second.counts.read).toBe(rules.length - SYNC_CHUNK_SIZE + 2);
  });

  it('stops before the chunk with a model error and keeps its rules out of the failed list', async () => {
    const rules = buildRules(210);
    const options = setup(rules.slice(0, 200), rules.slice(199));
    options.esClient.bulk.mockImplementation(async (params) => {
      const operations = params.operations as Array<{ rule_uuid?: string }>;
      return operations.some(({ rule_uuid: id }) => id === 'id-205')
        ? bulkError(429, 'inference_exception', 'rate limit')
        : bulkOk(params);
    });

    const result = await syncRuleSearchWalk(options);

    expect(result.error?.message).toContain('rate limit');
    expect(result.position).toEqual({ updatedAt: rules[199].updatedAt.toISOString() });
    expect(result.failed).toEqual([]);
    expect(result.counts.read).toBe(200);
  });

  it('retains the start position and skips all writes if one document read fails', async () => {
    const options = setup(buildRules(2));
    const start = { updatedAt: new Date(T0).toISOString() };
    const { esClient } = options;
    esClient.mget.mockResolvedValueOnce({
      docs: [
        { _index: 'i', _id: ruleSearchDocumentId(SPACE_ID, 'id-0'), found: false },
        {
          _index: 'i',
          _id: ruleSearchDocumentId(SPACE_ID, 'id-1'),
          error: { type: 'unavailable_shards_exception', reason: 'shard unavailable' },
        },
      ],
    });

    const result = await syncRuleSearchWalk({ ...options, start });

    expect(esClient.bulk).not.toHaveBeenCalled();
    expect(result.error?.message).toContain('shard unavailable');
    expect(result.position).toEqual(start);
    expect(result.failed).toEqual([]);
  });

  it('stops before the first chunk when the document read fails', async () => {
    const options = setup(buildRules(1));
    options.esClient.mget.mockRejectedValueOnce(new Error('index unavailable'));

    const result = await syncRuleSearchWalk(options);

    expect(result.error?.message).toBe('index unavailable');
    expect(result.position).toBeUndefined();
    expect(result.counts.read).toBe(0);
  });
});

describe('syncRuleChunk', () => {
  it('limits concurrent bulk requests for changed text to two', async () => {
    const rules = buildRules(SYNC_CHUNK_SIZE);
    const esClient = createEsClient();
    let active = 0;
    let peak = 0;
    esClient.bulk.mockImplementation(async (params) => {
      active++;
      peak = Math.max(peak, active);
      const response = await bulkOk(params);
      active--;
      return response;
    });

    const { counts } = await syncRuleChunk({ ...request, esClient, rules });

    expect(peak).toBe(2);
    expect(counts.written).toBe(rules.length);
    expect(counts.modelCalls).toBe(esClient.bulk.mock.calls.length);
  });

  it('skips a rule whose document has the same time and format version', async () => {
    const rule = buildRule(1, T0);
    const esClient = createEsClient(buildRuleSearchDocument(SPACE_ID, rule));

    const { counts } = await syncRuleChunk({ ...request, esClient, rules: [rule] });

    expect(counts).toMatchObject({ read: 1, skipped: 1, timeUpdated: 0, written: 0 });
    expect(esClient.bulk).not.toHaveBeenCalled();
  });

  it('updates the format version without a model call when the text stays the same', async () => {
    const rule = buildRule(1, T0);
    const esClient = createEsClient({
      ...buildRuleSearchDocument(SPACE_ID, rule),
      format_version: RULE_SEARCH_FORMAT_VERSION - 1,
    });

    const { counts } = await syncRuleChunk({ ...request, esClient, rules: [rule] });

    expect(counts).toMatchObject({ skipped: 0, timeUpdated: 1, modelCalls: 0 });
    expect(esClient.bulk.mock.calls[0][0].operations?.[1]).toMatchObject({
      doc: { format_version: RULE_SEARCH_FORMAT_VERSION },
    });
  });

  it('writes only the time when the text is the same, and indexes a changed text', async () => {
    const sameText = buildRule(1, T0 + 5);
    const changedText = buildRule(2, T0 + 5, 'New name');
    const esClient = createEsClient(
      buildRuleSearchDocument(SPACE_ID, buildRule(1, T0)),
      buildRuleSearchDocument(SPACE_ID, buildRule(2, T0))
    );

    const { counts } = await syncRuleChunk({
      ...request,
      esClient,
      rules: [sameText, changedText],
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

  it.each(['index', 'update'] as const)('records a rule with a failed %s', async (action) => {
    const rule = buildRule(1);
    const esClient =
      action === 'update'
        ? createEsClient(buildRuleSearchDocument(SPACE_ID, buildRule(1, T0)))
        : createEsClient();
    esClient.bulk.mockResolvedValueOnce(
      bulkError(400, 'document_parsing_exception', 'bad', action)
    );

    const { counts, failed } = await syncRuleChunk({ ...request, esClient, rules: [rule] });

    expect(counts).toMatchObject({ written: 0, timeUpdated: 0 });
    expect(failed).toEqual([{ id: rule.id, error: 'bad' }]);
  });
});
