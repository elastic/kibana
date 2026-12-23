/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { rulesClientMock } from '@kbn/alerting-plugin/server/rules_client.mock';
import { BadRequestError } from '@kbn/securitysolution-es-utils';
import { getRuleMock } from '../../../../routes/__mocks__/request_responses';
import { getQueryRuleParams } from '../../../../rule_schema/mocks';
import { getGapFilteredRuleIds } from '../../../logic/search/get_gap_filtered_rule_ids';
import {
  fetchExportRuleIds,
  fetchRuleIds,
  fetchRulesByIds,
  BulkActionRuleNotFoundError,
  MAX_IDS_PER_FETCH,
} from './fetch_rules';

jest.mock('../../../logic/search/get_gap_filtered_rule_ids');

const buildRule = (id: string) => ({ ...getRuleMock(getQueryRuleParams()), id });

const findResult = (ids: string[], total = ids.length) => ({
  page: 1,
  perPage: ids.length,
  total,
  data: ids.map(buildRule),
});

describe('fetchRuleIds', () => {
  let rulesClient: ReturnType<typeof rulesClientMock.create>;

  beforeEach(() => {
    rulesClient = rulesClientMock.create();
    jest.mocked(getGapFilteredRuleIds).mockReset();
  });

  it('returns request ids as they are, without searching', async () => {
    const ids = await fetchRuleIds({
      query: undefined,
      ids: ['a', 'b'],
      rulesClient,
      maxRules: 100,
    });

    expect(ids).toEqual(['a', 'b']);
    expect(rulesClient.find).not.toHaveBeenCalled();
  });

  it('resolves the ids matching a query, loading only the id field', async () => {
    rulesClient.find.mockResolvedValue(findResult(['a', 'b']));

    const ids = await fetchRuleIds({
      query: 'alert.attributes.enabled: true',
      ids: undefined,
      rulesClient,
      maxRules: 100,
    });

    expect(ids).toEqual(['a', 'b']);
    expect(rulesClient.find).toHaveBeenCalledWith({
      options: expect.objectContaining({ fields: ['id'], perPage: 100 }),
    });
  });

  it('throws a BadRequestError when more rules match than maxRules', async () => {
    rulesClient.find.mockResolvedValue(findResult(['a', 'b'], 101));

    await expect(
      fetchRuleIds({ query: undefined, ids: undefined, rulesClient, maxRules: 100 })
    ).rejects.toThrow(BadRequestError);
  });

  it('returns no ids without searching when no rules have gaps in the range', async () => {
    jest.mocked(getGapFilteredRuleIds).mockResolvedValue({ ruleIds: [], truncated: false });

    const ids = await fetchRuleIds({
      query: undefined,
      ids: undefined,
      rulesClient,
      maxRules: 100,
      gapRange: { start: '2026-12-01T00:00:00.000Z', end: '2026-12-02T00:00:00.000Z' },
      gapFillStatuses: ['unfilled'],
    });

    expect(ids).toEqual([]);
    expect(rulesClient.find).not.toHaveBeenCalled();
  });
});

describe('fetchRulesByIds', () => {
  let rulesClient: ReturnType<typeof rulesClientMock.create>;

  beforeEach(() => {
    rulesClient = rulesClientMock.create();
  });

  it('returns found rules in request order and missing ids as BulkActionRuleNotFoundError', async () => {
    rulesClient.find.mockResolvedValue(findResult(['b', 'a']));

    const { results, errors } = await fetchRulesByIds({ rulesClient, ids: ['a', 'missing', 'b'] });

    expect(results.map(({ item }) => item)).toEqual(['a', 'b']);
    expect(results.map(({ result }) => result.id)).toEqual(['a', 'b']);
    expect(errors).toHaveLength(1);
    expect(errors[0].item).toBe('missing');
    expect(errors[0].error).toBeInstanceOf(BulkActionRuleNotFoundError);
  });

  it('returns one result per requested id when ids repeat', async () => {
    rulesClient.find.mockResolvedValue(findResult(['a']));

    const { results } = await fetchRulesByIds({ rulesClient, ids: ['a', 'a'] });

    expect(results.map(({ item }) => item)).toEqual(['a', 'a']);
  });

  it('returns a plain error for every id when the search throws', async () => {
    rulesClient.find.mockRejectedValue(Boom.forbidden('Unauthorized'));

    const { results, errors } = await fetchRulesByIds({ rulesClient, ids: ['a', 'b'] });

    expect(results).toEqual([]);
    expect(errors.map(({ item }) => item)).toEqual(['a', 'b']);
    errors.forEach(({ error }) => {
      expect(error).not.toBeInstanceOf(BulkActionRuleNotFoundError);
      expect(error).toEqual(new Error('Unauthorized'));
    });
  });

  it('falls back to a generic message when the search error has none', async () => {
    rulesClient.find.mockRejectedValue(new Error(''));

    const { errors } = await fetchRulesByIds({ rulesClient, ids: ['a'] });

    expect(errors[0].error).toEqual(new Error('Error resolving the rule'));
  });

  it(`throws when given more than ${MAX_IDS_PER_FETCH} ids`, async () => {
    const ids = Array.from({ length: MAX_IDS_PER_FETCH + 1 }, (_, i) => `id-${i}`);

    await expect(fetchRulesByIds({ rulesClient, ids })).rejects.toThrow(
      `fetchRulesByIds accepts at most ${MAX_IDS_PER_FETCH} ids`
    );
    expect(rulesClient.find).not.toHaveBeenCalled();
  });
});

describe('fetchExportRuleIds', () => {
  let rulesClient: ReturnType<typeof rulesClientMock.create>;
  const abortSignal = new AbortController().signal;

  const exportResult = (ids: string[]) => ({
    ...findResult(ids),
    data: ids.map((id) => {
      const rule = buildRule(id);
      return { ...rule, params: { ...rule.params, ruleId: `rule-id-${id}` } };
    }),
  });

  beforeEach(() => {
    rulesClient = rulesClientMock.create();
  });

  it('returns rule ids in request order, loading only params.ruleId and leaving out missing ids', async () => {
    rulesClient.find.mockResolvedValue(exportResult(['b', 'a']));

    const ruleIds = await fetchExportRuleIds({
      rulesClient,
      ids: ['a', 'missing', 'b', 'a'],
      abortSignal,
    });

    expect(ruleIds).toEqual(['rule-id-a', 'rule-id-b', 'rule-id-a']);
    expect(rulesClient.find).toHaveBeenCalledWith({
      options: expect.objectContaining({ fields: ['params.ruleId'] }),
    });
  });

  it(`searches in batches of ${MAX_IDS_PER_FETCH} ids`, async () => {
    const ids = Array.from({ length: MAX_IDS_PER_FETCH + 1 }, (_, i) => `id-${i}`);
    rulesClient.find.mockResolvedValue(exportResult(ids));

    const ruleIds = await fetchExportRuleIds({ rulesClient, ids, abortSignal });

    expect(ruleIds).toHaveLength(ids.length);
    expect(rulesClient.find).toHaveBeenCalledTimes(2);
  });

  it('throws without searching when the request is aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      fetchExportRuleIds({ rulesClient, ids: ['a'], abortSignal: controller.signal })
    ).rejects.toThrow('Bulk action was aborted');
    expect(rulesClient.find).not.toHaveBeenCalled();
  });
});
