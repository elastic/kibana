/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { ALERTING_V2_INTERNAL_RULE_API_PATH } from '@kbn/alerting-v2-constants';
import { fetchRuleTagsSearch } from './fetch_rule_tags_search';

describe('fetchRuleTagsSearch', () => {
  it('searches the tags of alert rules', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValueOnce({ tags: ['prod', 'production'] });

    await expect(fetchRuleTagsSearch({ http, search: 'prod' })).resolves.toEqual([
      'prod',
      'production',
    ]);
    expect(http.get).toHaveBeenCalledWith(`${ALERTING_V2_INTERNAL_RULE_API_PATH}/tags`, {
      query: { search: 'prod', kind: 'alert' },
      signal: undefined,
    });
  });

  it('returns no tags when the user cannot read rules', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockRejectedValueOnce({ response: { status: 403 } });

    await expect(fetchRuleTagsSearch({ http, search: 'prod' })).resolves.toEqual([]);
  });

  it('rethrows other failures', async () => {
    const http = httpServiceMock.createStartContract();
    const error = { response: { status: 500 } };
    http.get.mockRejectedValueOnce(error);

    await expect(fetchRuleTagsSearch({ http, search: 'prod' })).rejects.toBe(error);
  });
});
