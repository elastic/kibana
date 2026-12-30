/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { QueryClient } from '@kbn/react-query';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { ALERTING_V2_INTERNAL_RULE_RESOLVE_IDS_BY_TAGS_API_PATH } from '@kbn/alerting-v2-constants';
import {
  RESOLVE_RULE_IDS_BY_TAGS_MAX_TAGS,
  RULE_TAG_RESOLUTION_LIMIT_EXCEEDED_CODE,
  RULE_TAG_RESOLUTION_MAX_IDS,
} from '@kbn/alerting-v2-schemas';
import { fetchTagRuleIds, normalizeSelectedTags, TagRuleIdsLimitError } from './fetch_tag_rule_ids';

const SPACE_ID = 'default';

const createQueryClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false } },
    logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
  });

describe('normalizeSelectedTags', () => {
  it('drops empty values, dedupes and sorts without trimming', () => {
    expect(normalizeSelectedTags(['prod ', 'infra', '', 'prod ', 'prod'])).toEqual([
      'infra',
      'prod',
      'prod ',
    ]);
  });

  it('returns an empty list for missing tags', () => {
    expect(normalizeSelectedTags(undefined)).toEqual([]);
    expect(normalizeSelectedTags(null)).toEqual([]);
  });
});

describe('fetchTagRuleIds', () => {
  it('resolves the normalized tags through the internal route', async () => {
    const http = httpServiceMock.createStartContract();
    http.post.mockResolvedValueOnce({ ids: ['rule-1'] });

    const ids = await fetchTagRuleIds({
      queryClient: createQueryClient(),
      spaceId: SPACE_ID,
      tags: ['prod', 'infra '],
      http,
    });

    expect(ids).toEqual(['rule-1']);
    expect(http.post).toHaveBeenCalledWith(ALERTING_V2_INTERNAL_RULE_RESOLVE_IDS_BY_TAGS_API_PATH, {
      body: JSON.stringify({ tags: ['infra ', 'prod'] }),
      signal: expect.anything(),
    });
  });

  it('returns no ids without a request when no tag is selected', async () => {
    const http = httpServiceMock.createStartContract();

    await expect(
      fetchTagRuleIds({ queryClient: createQueryClient(), spaceId: SPACE_ID, tags: [''], http })
    ).resolves.toEqual([]);

    expect(http.post).not.toHaveBeenCalled();
  });

  it('shares one request between concurrent callers with the same selection', async () => {
    const http = httpServiceMock.createStartContract();
    http.post.mockResolvedValue({ ids: ['rule-1'] });
    const queryClient = createQueryClient();

    const results = await Promise.all([
      fetchTagRuleIds({ queryClient, spaceId: SPACE_ID, tags: ['prod', 'infra'], http }),
      fetchTagRuleIds({ queryClient, spaceId: SPACE_ID, tags: ['infra', 'prod'], http }),
      fetchTagRuleIds({ queryClient, spaceId: SPACE_ID, tags: ['prod', 'infra'], http }),
    ]);

    expect(results).toEqual([['rule-1'], ['rule-1'], ['rule-1']]);
    expect(http.post).toHaveBeenCalledTimes(1);
  });

  it('returns no ids when the user cannot read rules', async () => {
    const http = httpServiceMock.createStartContract();
    http.post.mockRejectedValueOnce({ response: { status: 403 } });

    await expect(
      fetchTagRuleIds({ queryClient: createQueryClient(), spaceId: SPACE_ID, tags: ['prod'], http })
    ).resolves.toEqual([]);
  });

  it('tells the user to narrow the tags when the route rejects too many matching rules', async () => {
    const http = httpServiceMock.createStartContract();
    http.post.mockRejectedValueOnce({
      response: { status: 400 },
      body: { code: RULE_TAG_RESOLUTION_LIMIT_EXCEEDED_CODE, message: 'Tags match 20000 rules' },
    });

    const result = fetchTagRuleIds({
      queryClient: createQueryClient(),
      spaceId: SPACE_ID,
      tags: ['prod'],
      http,
    });

    await expect(result).rejects.toBeInstanceOf(TagRuleIdsLimitError);
    await expect(result).rejects.toThrow('Select fewer or more specific tags.');
  });

  it('tells the user to narrow the tags when batched selections merge to too many rules', async () => {
    const http = httpServiceMock.createStartContract();
    const idsFrom = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) => `${prefix}-${index}`);
    http.post
      .mockResolvedValueOnce({ ids: idsFrom('a', RULE_TAG_RESOLUTION_MAX_IDS) })
      .mockResolvedValueOnce({ ids: idsFrom('b', 1) });
    const tags = Array.from(
      { length: RESOLVE_RULE_IDS_BY_TAGS_MAX_TAGS + 1 },
      (_, index) => `tag-${index}`
    );

    await expect(
      fetchTagRuleIds({ queryClient: createQueryClient(), spaceId: SPACE_ID, tags, http })
    ).rejects.toBeInstanceOf(TagRuleIdsLimitError);
  });

  it('rejects instead of returning ids when the caller was cancelled during the resolution', async () => {
    const http = httpServiceMock.createStartContract();
    const controller = new AbortController();
    http.post.mockImplementationOnce(async () => {
      controller.abort();
      return { ids: ['rule-1'] };
    });

    await expect(
      fetchTagRuleIds({
        queryClient: createQueryClient(),
        spaceId: SPACE_ID,
        tags: ['prod'],
        http,
        abortSignal: controller.signal,
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('rethrows any other failure so the filter never runs without the rule tags', async () => {
    const http = httpServiceMock.createStartContract();
    const error = { response: { status: 400 }, message: 'too many rules' };
    http.post.mockRejectedValueOnce(error);

    await expect(
      fetchTagRuleIds({ queryClient: createQueryClient(), spaceId: SPACE_ID, tags: ['prod'], http })
    ).rejects.toBe(error);
  });
});
