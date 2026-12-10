/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { fetchUniqueRuleId } from './fetch_unique_rule_id';

describe('fetchUniqueRuleId', () => {
  const setId = 'test-set';

  it('tries another candidate after a collision and returns the candidate Elasticsearch could not find', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    const lookup = client.synonyms.getSynonymRule;
    lookup
      .mockResolvedValueOnce({ id: 'existing', synonyms: 'a, b' })
      .mockRejectedValueOnce(Object.assign(new Error('Not found'), { statusCode: 404 }));

    const id = await fetchUniqueRuleId(client, setId);

    expect(lookup).toHaveBeenCalledTimes(2);
    expect(lookup).toHaveBeenNthCalledWith(2, { set_id: setId, rule_id: id });
  });

  it.each([
    Object.assign(new Error('Service unavailable'), { statusCode: 503 }),
    new Error('Connection timed out'),
  ])('propagates %s', async (error) => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    client.synonyms.getSynonymRule.mockRejectedValueOnce(error);

    await expect(fetchUniqueRuleId(client, setId)).rejects.toBe(error);
    expect(client.synonyms.getSynonymRule).toHaveBeenCalledTimes(1);
  });
});
