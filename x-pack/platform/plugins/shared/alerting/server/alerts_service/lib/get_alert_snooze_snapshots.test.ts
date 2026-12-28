/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { getAlertSnoozeSnapshots } from './get_alert_snooze_snapshots';

describe('getAlertSnoozeSnapshots', () => {
  test('returns empty map without calling ES when indices, targets, or fields are empty', async () => {
    const logger = loggingSystemMock.createLogger();
    const clusterClient = elasticsearchServiceMock.createClusterClient().asInternalUser;

    expect(
      await getAlertSnoozeSnapshots({
        logger,
        esClient: clusterClient,
        indices: [],
        targets: [{ ruleId: 'rule-1', alertInstanceIds: ['inst-1'] }],
        fields: ['host.name'],
      })
    ).toEqual(new Map());

    expect(
      await getAlertSnoozeSnapshots({
        logger,
        esClient: clusterClient,
        indices: ['.alerts-test'],
        targets: [{ ruleId: 'rule-1', alertInstanceIds: ['inst-1'] }],
        fields: [],
      })
    ).toEqual(new Map());

    expect(clusterClient.search).not.toHaveBeenCalled();
  });

  test('fetches active alert snapshots with top_hits and preserves raw field shapes', async () => {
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
                  {
                    key: 'inst-1',
                    doc_count: 1,
                    latest_doc: {
                      hits: {
                        total: 1,
                        hits: [
                          {
                            _index: '.alerts-test',
                            _id: 'doc-1',
                            _source: {
                              'host.name': 'web-01',
                              'kibana.alert.rule.tags': ['prod'],
                            },
                          },
                        ],
                      },
                    },
                  },
                  {
                    key: 'inst-2',
                    doc_count: 1,
                    latest_doc: {
                      hits: {
                        total: 1,
                        hits: [
                          {
                            _index: '.alerts-test',
                            _id: 'doc-2',
                            _source: {
                              'host.name': 'web-02',
                            },
                          },
                        ],
                      },
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    });

    const result = await getAlertSnoozeSnapshots({
      logger,
      esClient: clusterClient,
      indices: ['.alerts-test'],
      targets: [{ ruleId: 'rule-1', alertInstanceIds: ['inst-1', 'inst-2', 'missing'] }],
      fields: ['host.name', 'kibana.alert.rule.tags'],
    });

    expect(clusterClient.search).toHaveBeenCalledWith({
      index: ['.alerts-test'],
      allow_no_indices: true,
      ignore_unavailable: true,
      size: 0,
      query: {
        bool: {
          must: [{ term: { 'kibana.alert.status': 'active' } }],
          should: [
            {
              bool: {
                must: [{ term: { 'kibana.alert.rule.uuid': 'rule-1' } }],
                filter: [
                  { terms: { 'kibana.alert.instance.id': ['inst-1', 'inst-2', 'missing'] } },
                ],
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
              terms: { field: 'kibana.alert.instance.id', size: 3 },
              aggs: {
                latest_doc: {
                  top_hits: {
                    size: 1,
                    _source: {
                      includes: ['host.name', 'kibana.alert.rule.tags'],
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    expect(result.get('rule-1')?.get('inst-1')).toEqual({
      'host.name': 'web-01',
      'kibana.alert.rule.tags': ['prod'],
    });
    expect(result.get('rule-1')?.get('inst-2')).toEqual({
      'host.name': 'web-02',
      'kibana.alert.rule.tags': null,
    });
    expect(result.get('rule-1')?.get('missing')).toBeUndefined();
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
                  {
                    key: 'inst-1',
                    doc_count: 1,
                    latest_doc: {
                      hits: {
                        total: 1,
                        hits: [
                          { _index: '.alerts-test', _id: 'd1', _source: { 'host.name': 'h1' } },
                        ],
                      },
                    },
                  },
                  {
                    key: 'inst-2',
                    doc_count: 1,
                    latest_doc: {
                      hits: {
                        total: 1,
                        hits: [
                          { _index: '.alerts-test', _id: 'd2', _source: { 'host.name': 'h2' } },
                        ],
                      },
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    });

    const result = await getAlertSnoozeSnapshots({
      logger,
      esClient: clusterClient,
      indices: ['.alerts-test'],
      targets: [
        { ruleId: 'rule-1', alertInstanceIds: ['inst-1'] },
        { ruleId: 'rule-1', alertInstanceIds: ['inst-2', 'inst-1'] },
      ],
      fields: ['host.name'],
    });

    expect(clusterClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          bool: {
            must: [{ term: { 'kibana.alert.status': 'active' } }],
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
                aggs: {
                  latest_doc: {
                    top_hits: {
                      size: 1,
                      _source: { includes: ['host.name'] },
                    },
                  },
                },
              },
            },
          },
        },
      })
    );
    expect(result.get('rule-1')?.get('inst-1')).toEqual({ 'host.name': 'h1' });
    expect(result.get('rule-1')?.get('inst-2')).toEqual({ 'host.name': 'h2' });
  });

  test('logs and rethrows when search fails', async () => {
    const logger = loggingSystemMock.createLogger();
    const clusterClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    clusterClient.search.mockRejectedValueOnce(new Error('search failed'));

    await expect(
      getAlertSnoozeSnapshots({
        logger,
        esClient: clusterClient,
        indices: ['.alerts-test'],
        targets: [{ ruleId: 'rule-1', alertInstanceIds: ['inst-1'] }],
        fields: ['host.name'],
      })
    ).rejects.toThrow('search failed');

    expect(logger.error).toHaveBeenCalledWith(
      'Error fetching snooze snapshots across 1 rules - search failed'
    );
  });
});
