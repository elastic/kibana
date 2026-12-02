/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import {
  ALERTING_V2_INTERNAL_RULE_RESOLVE_IDS_BY_TAGS_API_PATH,
  MAX_TAG_LENGTH,
} from '@kbn/alerting-v2-constants';
import {
  RESOLVE_RULE_IDS_BY_TAGS_MAX_TAGS,
  RULE_TAG_RESOLUTION_MAX_IDS,
} from '@kbn/alerting-v2-schemas';
import { resolveRuleIdsByTags, RuleTagResolutionLimitError } from './resolve_rule_ids_by_tags';

describe('resolveRuleIdsByTags', () => {
  it('leaves out tags longer than a rule tag can be', async () => {
    const http = httpServiceMock.createStartContract();
    http.post.mockResolvedValueOnce({ ids: ['rule-1'] });
    const tooLong = 'x'.repeat(MAX_TAG_LENGTH + 1);

    await resolveRuleIdsByTags({ http, tags: ['prod', tooLong] });

    expect(http.post).toHaveBeenCalledTimes(1);
    expect(http.post).toHaveBeenCalledWith(ALERTING_V2_INTERNAL_RULE_RESOLVE_IDS_BY_TAGS_API_PATH, {
      body: JSON.stringify({ tags: ['prod'] }),
      signal: undefined,
    });
  });

  it('returns no ids without a request when every tag is too long to be a rule tag', async () => {
    const http = httpServiceMock.createStartContract();

    await expect(
      resolveRuleIdsByTags({ tags: ['x'.repeat(MAX_TAG_LENGTH + 1)], http })
    ).resolves.toEqual([]);

    expect(http.post).not.toHaveBeenCalled();
  });

  it('splits large selections into requests the route accepts and merges their ids', async () => {
    const http = httpServiceMock.createStartContract();
    http.post
      .mockResolvedValueOnce({ ids: ['rule-1', 'rule-2'] })
      .mockResolvedValueOnce({ ids: ['rule-2', 'rule-3'] });
    const tags = Array.from(
      { length: RESOLVE_RULE_IDS_BY_TAGS_MAX_TAGS + 1 },
      (_, index) => `tag-${String(index).padStart(3, '0')}`
    );

    const ids = await resolveRuleIdsByTags({ tags, http });

    const requestedTags = http.post.mock.calls.map(
      (call) => JSON.parse((call as unknown as [string, { body: string }])[1].body).tags
    );
    expect(requestedTags.map((chunkTags: string[]) => chunkTags.length)).toEqual([
      RESOLVE_RULE_IDS_BY_TAGS_MAX_TAGS,
      1,
    ]);
    expect(requestedTags.flat()).toEqual(tags);
    expect(ids).toEqual(['rule-1', 'rule-2', 'rule-3']);
  });

  it('rejects chunked selections whose merged ids exceed the rule id limit', async () => {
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

    const error = await resolveRuleIdsByTags({ tags, http }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RuleTagResolutionLimitError);
    expect(error).toMatchObject({
      matchCount: RULE_TAG_RESOLUTION_MAX_IDS + 1,
      limit: RULE_TAG_RESOLUTION_MAX_IDS,
    });
  });
});
