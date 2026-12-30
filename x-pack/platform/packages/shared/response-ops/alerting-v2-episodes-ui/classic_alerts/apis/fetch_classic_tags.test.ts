/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { fetchClassicAlertsTags } from './fetch_classic_tags';

const mockHttp = httpServiceMock.createStartContract();

const TEST_RULE_TYPE_IDS = ['observability.rules.custom_threshold', '.es-query'];

const getRequestBody = () => {
  const [, callOptions] = mockHttp.post.mock.calls[0] as unknown as [string, { body: string }];
  return JSON.parse(callOptions.body);
};

describe('fetchClassicAlertsTags', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('extracts tag keys from the terms aggregation', async () => {
    mockHttp.post.mockResolvedValue({
      hits: { hits: [] },
      aggregations: {
        tags: {
          buckets: [
            { key: 'production', doc_count: 10 },
            { key: 'staging', doc_count: 5 },
          ],
        },
      },
    });

    const tags = await fetchClassicAlertsTags({
      ruleTypeIds: TEST_RULE_TYPE_IDS,
      services: { http: mockHttp },
    });

    expect(tags).toEqual(['production', 'staging']);
  });

  it('returns empty array when no buckets', async () => {
    mockHttp.post.mockResolvedValue({
      hits: { hits: [] },
      aggregations: { tags: { buckets: [] } },
    });

    const tags = await fetchClassicAlertsTags({
      ruleTypeIds: TEST_RULE_TYPE_IDS,
      services: { http: mockHttp },
    });
    expect(tags).toEqual([]);
  });

  it('lists workflow tags only when not searching', async () => {
    mockHttp.post.mockResolvedValue({
      hits: { hits: [] },
      aggregations: { tags: { buckets: [] } },
    });

    await fetchClassicAlertsTags({ ruleTypeIds: TEST_RULE_TYPE_IDS, services: { http: mockHttp } });

    const body = getRequestBody();
    expect(body.aggs).toEqual({
      tags: { terms: { field: 'kibana.alert.workflow_tags', size: 500 } },
    });
  });

  it('searches workflow and rule tags containing the escaped text in any case and merges them', async () => {
    mockHttp.post.mockResolvedValue({
      hits: { hits: [] },
      aggregations: {
        tags_exact: { buckets: [] },
        rule_tags_exact: { buckets: [] },
        tags: { buckets: [{ key: 'prod.alert', doc_count: 2 }] },
        rule_tags: {
          buckets: [
            { key: 'prod.rule', doc_count: 4 },
            { key: 'prod.alert', doc_count: 1 },
          ],
        },
      },
    });

    const tags = await fetchClassicAlertsTags({
      ruleTypeIds: TEST_RULE_TYPE_IDS,
      search: ' prod. ',
      services: { http: mockHttp },
    });

    const body = getRequestBody();
    expect(body.aggs).toEqual({
      tags_exact: {
        terms: { field: 'kibana.alert.workflow_tags', size: 1, include: ['prod.'] },
      },
      rule_tags_exact: {
        terms: { field: 'kibana.alert.rule.tags', size: 1, include: ['prod.'] },
      },
      tags: {
        terms: {
          field: 'kibana.alert.workflow_tags',
          size: 50,
          include: '.*[pP][rR][oO][dD]\\..*',
        },
      },
      rule_tags: {
        terms: { field: 'kibana.alert.rule.tags', size: 50, include: '.*[pP][rR][oO][dD]\\..*' },
      },
    });
    expect(tags).toEqual(['prod.alert', 'prod.rule']);
  });

  it('includes a tag equal to the search text even when the other matches leave it out', async () => {
    mockHttp.post.mockResolvedValue({
      hits: { hits: [] },
      aggregations: {
        tags_exact: { buckets: [] },
        rule_tags_exact: { buckets: [{ key: 'prod', doc_count: 1 }] },
        tags: { buckets: [{ key: 'prod-db', doc_count: 9 }] },
        rule_tags: { buckets: [{ key: 'prod-api', doc_count: 7 }] },
      },
    });

    const tags = await fetchClassicAlertsTags({
      ruleTypeIds: TEST_RULE_TYPE_IDS,
      search: 'prod',
      services: { http: mockHttp },
    });

    expect(tags).toEqual(['prod-db', 'prod-api', 'prod']);
  });
});
