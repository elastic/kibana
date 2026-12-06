/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import { COMPARATORS } from '@kbn/alerting-comparators';
import type {
  CustomMetricExpressionParams,
  SearchConfigurationType,
} from '../../../../../common/custom_threshold_rule/types';
import { Aggregators } from '../../../../../common/custom_threshold_rule/types';
import { UNGROUPED_FACTORY_KEY } from '../constants';
import { getData } from './get_data';
import { getElasticsearchMetricQuery } from './metric_query';

jest.mock('./metric_query', () => ({
  getElasticsearchMetricQuery: jest.fn(),
}));

const mockedGetElasticsearchMetricQuery = getElasticsearchMetricQuery as jest.MockedFunction<
  typeof getElasticsearchMetricQuery
>;

const params: CustomMetricExpressionParams = {
  metrics: [
    {
      name: 'A',
      aggType: Aggregators.LAST_VALUE,
      field: 'system.cpu.total.norm.pct',
    },
  ],
  timeSize: 1,
  timeUnit: 'm',
  threshold: [1],
  comparator: COMPARATORS.GREATER_THAN,
};

const searchConfiguration: SearchConfigurationType = {
  index: {
    index: {
      id: 'metrics-*',
      name: 'Metrics',
      timeFieldName: '@timestamp',
      title: 'metrics-*',
    },
  },
  query: {
    language: 'kuery',
    query: '',
  },
};

const esQueryConfig = {
  allowLeadingWildcards: true,
  queryStringOptions: {},
  ignoreFilterIfFieldNotInIndex: false,
};

const logger = { debug: jest.fn() } as unknown as Logger;

const expectedNoDataResponse = {
  [UNGROUPED_FACTORY_KEY]: {
    value: null,
    trigger: false,
    warn: false,
    bucketKey: { groupBy0: UNGROUPED_FACTORY_KEY },
  },
};

const callGetData = (search: ElasticsearchClient['search'], groupBy?: string | string[]) =>
  getData(
    { search } as ElasticsearchClient,
    params,
    'metrics-*',
    '@timestamp',
    groupBy,
    searchConfiguration,
    undefined,
    esQueryConfig,
    100,
    false,
    { start: 0, end: 1 },
    logger
  );

describe('getData', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedGetElasticsearchMetricQuery.mockReturnValue({
      track_total_hits: true,
      query: { bool: { must: [], must_not: [], filter: [], should: [] } },
      size: 0,
      aggs: {},
    });
  });

  it('returns no data when a last value aggregation has no numeric bucket path value', async () => {
    const response = await callGetData(
      jest.fn().mockRejectedValue({
        meta: {
          body: {
            error: {
              type: 'search_phase_execution_exception',
              reason: 'all shards failed',
              root_cause: [
                {
                  type: 'illegal_argument_exception',
                  reason:
                    'buckets_path must reference either a number value or a single value numeric metric aggregation',
                },
              ],
            },
          },
        },
      })
    );

    expect(response).toEqual(expectedNoDataResponse);
  });

  it('returns no data when a last value no-data error is surfaced as a message', async () => {
    const response = await callGetData(
      jest.fn().mockRejectedValue({
        message:
          'buckets_path must reference either a number value or a single value numeric metric aggregation',
      })
    );

    expect(response).toEqual(expectedNoDataResponse);
  });

  it('returns no data when the last value error only carries the reason in caused_by', async () => {
    const response = await callGetData(
      jest.fn().mockRejectedValue({
        meta: {
          body: {
            error: {
              type: 'search_phase_execution_exception',
              reason: '',
              root_cause: [],
              failed_shards: [],
              caused_by: {
                type: 'illegal_argument_exception',
                reason:
                  'buckets_path must reference either a number value or a single value numeric metric aggregation',
              },
            },
          },
        },
      })
    );

    expect(response).toEqual(expectedNoDataResponse);
  });

  it('rethrows the last value error for a grouped search instead of returning the ungrouped no-data response', async () => {
    const error = {
      meta: {
        body: {
          error: {
            type: 'search_phase_execution_exception',
            reason: '',
            root_cause: [],
            failed_shards: [],
            caused_by: {
              type: 'illegal_argument_exception',
              reason:
                'buckets_path must reference either a number value or a single value numeric metric aggregation',
            },
          },
        },
      },
    };

    await expect(callGetData(jest.fn().mockRejectedValue(error), 'host.name')).rejects.toBe(error);
  });

  it('returns no value for a group whose current period bucket was removed, and keeps the other groups', async () => {
    const response = await callGetData(
      jest.fn().mockResolvedValue({
        aggregations: {
          groupings: {
            buckets: [
              {
                key: { groupBy0: 'host-a' },
                doc_count: 10,
                missingGroup: { value: 0 },
                shouldWarn: { value: 0 },
                shouldTrigger: { value: 1 },
                currentPeriod: {
                  buckets: { all: { doc_count: 10, aggregatedValue: { value: 0.56 } } },
                },
              },
              {
                key: { groupBy0: 'host-e' },
                doc_count: 3,
                missingGroup: { value: 0 },
                currentPeriod: { buckets: {} },
              },
            ],
          },
        },
        _shards: { successful: 1 },
      }),
      'host.name'
    );

    expect(response['host-a']).toEqual(expect.objectContaining({ value: 0.56, trigger: true }));
    expect(response['host-e']).toEqual(
      expect.objectContaining({ value: null, trigger: false, warn: false })
    );
    expect(response).not.toHaveProperty(UNGROUPED_FACTORY_KEY);
  });

  it('returns no data for an ungrouped search whose current period bucket was removed', async () => {
    const response = await callGetData(
      jest.fn().mockResolvedValue({
        aggregations: {
          all: { buckets: { all: { doc_count: 3, currentPeriod: { buckets: {} } } } },
        },
        _shards: { successful: 1 },
      })
    );

    expect(response).toEqual(expectedNoDataResponse);
  });

  it('returns an empty result when a grouped search has no surviving composite buckets', async () => {
    const response = await callGetData(
      jest.fn().mockResolvedValue({
        aggregations: {
          groupings: {
            buckets: [],
          },
        },
        _shards: {
          successful: 1,
        },
      }),
      'host.name'
    );

    expect(response).toEqual({});
    expect(response).not.toHaveProperty(UNGROUPED_FACTORY_KEY);
  });

  it('returns a fresh object for each no-data call so in-place mutation cannot leak across rules', async () => {
    const search = jest.fn().mockResolvedValue({
      _shards: { successful: 0 },
    });

    const first = await callGetData(search, 'host.name');
    const second = await callGetData(search, 'host.name');

    expect(first).toEqual(expectedNoDataResponse);
    expect(second).toEqual(expectedNoDataResponse);
    expect(first).not.toBe(second);

    first[UNGROUPED_FACTORY_KEY].value = 42;
    expect(second[UNGROUPED_FACTORY_KEY].value).toBeNull();
  });

  it('does not leak missingGroup entries from one grouped call into a subsequent call with different groupBy', async () => {
    const searchWithMissingGroup = jest.fn().mockResolvedValue({
      aggregations: {
        groupings: {
          buckets: [
            {
              key: { groupBy0: 'prod-host-1' },
              doc_count: 0,
              missingGroup: { value: 1 },
              shouldWarn: { value: 0 },
              shouldTrigger: { value: 0 },
              currentPeriod: {
                buckets: { all: { doc_count: 0, aggregatedValue: { value: null } } },
              },
            },
          ],
        },
      },
      _shards: { successful: 1 },
    });

    const firstResult = await callGetData(searchWithMissingGroup, 'host.name');
    expect(firstResult).toHaveProperty('prod-host-1');
    expect(firstResult['prod-host-1'].value).toBeNull();

    const searchWithNormalBuckets = jest.fn().mockResolvedValue({
      aggregations: {
        groupings: {
          buckets: [
            {
              key: { groupBy0: 'production' },
              doc_count: 10,
              shouldWarn: { value: 0 },
              shouldTrigger: { value: 0 },
              currentPeriod: {
                buckets: { all: { doc_count: 10, aggregatedValue: { value: 10 } } },
              },
            },
          ],
        },
      },
      _shards: { successful: 1 },
    });

    const secondResult = await callGetData(searchWithNormalBuckets, 'environment');
    expect(secondResult).toHaveProperty('production');
    expect(secondResult).not.toHaveProperty('prod-host-1');
  });

  it('throws other Elasticsearch errors', async () => {
    const error = new Error('Elasticsearch failed for another reason');

    await expect(callGetData(jest.fn().mockRejectedValue(error))).rejects.toThrow(error);
  });

  it('unflattens flat dotted additional context from top_hits _source', async () => {
    const response = await callGetData(
      jest.fn().mockResolvedValue({
        aggregations: {
          groupings: {
            buckets: [
              {
                key: { groupBy0: 'host1' },
                shouldWarn: { value: 0 },
                shouldTrigger: { value: 1 },
                currentPeriod: {
                  buckets: {
                    all: {
                      aggregatedValue: { value: 100 },
                    },
                  },
                },
                additionalContext: {
                  hits: {
                    hits: [
                      {
                        _source: {
                          'host.hostname': 'host1',
                          'host.name': 'host1-name',
                        },
                      },
                    ],
                  },
                },
              },
            ],
          },
        },
        _shards: {
          successful: 1,
        },
      }),
      'host.hostname'
    );

    expect(response.host1).toEqual(
      expect.objectContaining({
        trigger: true,
        value: 100,
        flattenGrouping: { 'host.hostname': 'host1' },
        host: {
          hostname: 'host1',
          name: 'host1-name',
        },
      })
    );
  });

  it('keeps already-nested additional context from top_hits _source', async () => {
    const response = await callGetData(
      jest.fn().mockResolvedValue({
        aggregations: {
          groupings: {
            buckets: [
              {
                key: { groupBy0: 'host1' },
                shouldWarn: { value: 0 },
                shouldTrigger: { value: 1 },
                currentPeriod: {
                  buckets: {
                    all: {
                      aggregatedValue: { value: 100 },
                    },
                  },
                },
                additionalContext: {
                  hits: {
                    hits: [
                      {
                        _source: {
                          host: {
                            hostname: 'host1',
                            name: 'host1-name',
                          },
                        },
                      },
                    ],
                  },
                },
              },
            ],
          },
        },
        _shards: {
          successful: 1,
        },
      }),
      'host.hostname'
    );

    expect(response.host1).toEqual(
      expect.objectContaining({
        trigger: true,
        value: 100,
        flattenGrouping: { 'host.hostname': 'host1' },
        host: {
          hostname: 'host1',
          name: 'host1-name',
        },
      })
    );
  });
});
