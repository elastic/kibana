/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { getExistingAlerts } from './get_existing_alerts';

describe('getExistingAlerts', () => {
  test('returns empty map without calling ES when indices or targets are empty', async () => {
    const logger = loggingSystemMock.createLogger();
    const clusterClient = elasticsearchServiceMock.createClusterClient().asInternalUser;

    expect(
      await getExistingAlerts({
        logger,
        esClient: clusterClient,
        indices: [],
        targets: [{ ruleId: 'rule-1', alertInstanceIds: ['inst-1'] }],
      })
    ).toEqual(new Map());

    expect(
      await getExistingAlerts({
        logger,
        esClient: clusterClient,
        indices: ['.alerts-test'],
        targets: [{ ruleId: 'rule-1', alertInstanceIds: [] }],
      })
    ).toEqual(new Map());

    expect(clusterClient.search).not.toHaveBeenCalled();
  });

  test('searches with batched query and nested terms aggregations', async () => {
    const logger = loggingSystemMock.createLogger();
    const clusterClient = elasticsearchServiceMock.createClusterClient().asInternalUser;

    clusterClient.search.mockResponseOnce({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { total: 3, hits: [] },
      aggregations: {
        by_rule: {
          doc_count_error_upper_bound: 0,
          sum_other_doc_count: 0,
          buckets: [
            {
              key: 'rule-1',
              doc_count: 2,
              by_instance: {
                doc_count_error_upper_bound: 0,
                sum_other_doc_count: 0,
                buckets: [
                  { key: 'inst-1', doc_count: 1 },
                  { key: 'inst-2', doc_count: 1 },
                ],
              },
            },
            {
              key: 'rule-2',
              doc_count: 1,
              by_instance: {
                doc_count_error_upper_bound: 0,
                sum_other_doc_count: 0,
                buckets: [{ key: 'inst-3', doc_count: 1 }],
              },
            },
          ],
        },
      },
    });

    const result = await getExistingAlerts({
      logger,
      esClient: clusterClient,
      indices: ['.alerts-obs', '.alerts-stack'],
      targets: [
        { ruleId: 'rule-1', alertInstanceIds: ['inst-1', 'inst-2', 'missing'] },
        { ruleId: 'rule-2', alertInstanceIds: ['inst-3'] },
      ],
    });

    expect(clusterClient.search).toHaveBeenCalledWith({
      index: ['.alerts-obs', '.alerts-stack'],
      allow_no_indices: true,
      ignore_unavailable: true,
      size: 0,
      query: {
        bool: {
          should: [
            {
              bool: {
                must: [{ term: { 'kibana.alert.rule.uuid': 'rule-1' } }],
                filter: [
                  { terms: { 'kibana.alert.instance.id': ['inst-1', 'inst-2', 'missing'] } },
                ],
              },
            },
            {
              bool: {
                must: [{ term: { 'kibana.alert.rule.uuid': 'rule-2' } }],
                filter: [{ terms: { 'kibana.alert.instance.id': ['inst-3'] } }],
              },
            },
          ],
          minimum_should_match: 1,
        },
      },
      aggs: {
        by_rule: {
          terms: { field: 'kibana.alert.rule.uuid', size: 2 },
          aggs: {
            by_instance: {
              terms: { field: 'kibana.alert.instance.id', size: 3 },
            },
          },
        },
      },
    });

    expect(result.get('rule-1')).toEqual(new Set(['inst-1', 'inst-2']));
    expect(result.get('rule-2')).toEqual(new Set(['inst-3']));
  });

  test('merges duplicate ruleId targets before computing aggregation sizes', async () => {
    const logger = loggingSystemMock.createLogger();
    const clusterClient = elasticsearchServiceMock.createClusterClient().asInternalUser;

    clusterClient.search.mockResponseOnce({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { total: 2, hits: [] },
      aggregations: {
        by_rule: {
          doc_count_error_upper_bound: 0,
          sum_other_doc_count: 0,
          buckets: [
            {
              key: 'rule-1',
              doc_count: 2,
              by_instance: {
                doc_count_error_upper_bound: 0,
                sum_other_doc_count: 0,
                buckets: [
                  { key: 'inst-1', doc_count: 1 },
                  { key: 'inst-2', doc_count: 1 },
                ],
              },
            },
          ],
        },
      },
    });

    const result = await getExistingAlerts({
      logger,
      esClient: clusterClient,
      indices: ['.alerts-test'],
      targets: [
        { ruleId: 'rule-1', alertInstanceIds: ['inst-1'] },
        { ruleId: 'rule-1', alertInstanceIds: ['inst-2', 'inst-1'] },
      ],
    });

    expect(clusterClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          bool: {
            should: [
              {
                bool: {
                  must: [{ term: { 'kibana.alert.rule.uuid': 'rule-1' } }],
                  filter: [{ terms: { 'kibana.alert.instance.id': ['inst-1', 'inst-2'] } }],
                },
              },
            ],
            minimum_should_match: 1,
          },
        },
        aggs: {
          by_rule: {
            terms: { field: 'kibana.alert.rule.uuid', size: 1 },
            aggs: {
              by_instance: {
                terms: { field: 'kibana.alert.instance.id', size: 2 },
              },
            },
          },
        },
      })
    );
    expect(result.get('rule-1')).toEqual(new Set(['inst-1', 'inst-2']));
  });

  test('logs and rethrows when search fails', async () => {
    const logger = loggingSystemMock.createLogger();
    const clusterClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    clusterClient.search.mockRejectedValueOnce(new Error('ES unavailable'));

    await expect(
      getExistingAlerts({
        logger,
        esClient: clusterClient,
        indices: ['.alerts-test'],
        targets: [{ ruleId: 'rule-1', alertInstanceIds: ['inst-1'] }],
      })
    ).rejects.toThrow('ES unavailable');

    expect(logger.error).toHaveBeenCalledWith(
      'Error checking for existing alerts across 1 rules - ES unavailable'
    );
  });
});
