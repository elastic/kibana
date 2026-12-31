/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import {
  ALERTING_V2_INTERNAL_RULE_API_PATH,
  ALERTING_V2_RULE_API_PATH,
  MAX_TAG_LENGTH,
} from '@kbn/alerting-v2-constants';
import { fetchRuleTagsSearch } from './fetch_rule_tags_search';

const TAGS_PATH = `${ALERTING_V2_INTERNAL_RULE_API_PATH}/tags`;

const mockResponses = (
  http: ReturnType<typeof httpServiceMock.createStartContract>,
  { tags, total }: { tags: string[]; total: number }
) => {
  http.get.mockImplementation(((path: string) =>
    Promise.resolve(path === TAGS_PATH ? { tags } : { items: [], total })) as typeof http.get);
};

describe('fetchRuleTagsSearch', () => {
  it('searches the tags of alert rules', async () => {
    const http = httpServiceMock.createStartContract();
    mockResponses(http, { tags: ['prod', 'production'], total: 0 });

    await expect(fetchRuleTagsSearch({ http, search: 'prod' })).resolves.toEqual([
      'prod',
      'production',
    ]);
    expect(http.get).toHaveBeenCalledWith(TAGS_PATH, {
      query: { search: 'prod', kind: 'alert' },
      signal: undefined,
    });
  });

  it('looks up the exact tag on alert rules', async () => {
    const http = httpServiceMock.createStartContract();
    mockResponses(http, { tags: [], total: 0 });

    await fetchRuleTagsSearch({ http, search: 'prod"' });

    expect(http.get).toHaveBeenCalledWith(ALERTING_V2_RULE_API_PATH, {
      query: { filter: '(kind: alert AND metadata.tags: "prod\\"")', per_page: 1 },
      signal: undefined,
    });
  });

  it('includes the exact tag when the prefix search leaves it out', async () => {
    const http = httpServiceMock.createStartContract();
    mockResponses(http, { tags: ['prod-db', 'prod-api'], total: 3 });

    await expect(fetchRuleTagsSearch({ http, search: 'prod' })).resolves.toEqual([
      'prod-db',
      'prod-api',
      'prod',
    ]);
  });

  it('lists the exact tag once when the prefix search also returns it', async () => {
    const http = httpServiceMock.createStartContract();
    mockResponses(http, { tags: ['prod-db', 'prod'], total: 1 });

    await expect(fetchRuleTagsSearch({ http, search: 'prod' })).resolves.toEqual([
      'prod-db',
      'prod',
    ]);
  });

  it('skips the exact lookup for text longer than a rule tag can be', async () => {
    const http = httpServiceMock.createStartContract();
    mockResponses(http, { tags: [], total: 1 });

    await fetchRuleTagsSearch({ http, search: 'x'.repeat(MAX_TAG_LENGTH + 1) });

    expect(http.get).toHaveBeenCalledTimes(1);
    expect(http.get).toHaveBeenCalledWith(TAGS_PATH, expect.anything());
  });

  it('returns no tags when the user cannot read rules', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockRejectedValue({ response: { status: 403 } });

    await expect(fetchRuleTagsSearch({ http, search: 'prod' })).resolves.toEqual([]);
  });

  it('rethrows other failures', async () => {
    const http = httpServiceMock.createStartContract();
    const error = { response: { status: 500 } };
    http.get.mockRejectedValue(error);

    await expect(fetchRuleTagsSearch({ http, search: 'prod' })).rejects.toBe(error);
  });
});
