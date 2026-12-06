/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment';
import type { DataViewBase } from '@kbn/es-query';
import type {
  CustomMetricExpressionParams,
  SearchConfigurationType,
} from '../../../../../common/custom_threshold_rule/types';
import { Aggregators } from '../../../../../common/custom_threshold_rule/types';
import { getElasticsearchMetricQuery } from './metric_query';
import { COMPARATORS } from '@kbn/alerting-comparators';

describe("The Metric Threshold Alert's getElasticsearchMetricQuery", () => {
  const expressionParams: CustomMetricExpressionParams = {
    metrics: [
      {
        name: 'A',
        aggType: Aggregators.AVERAGE,
        field: 'system.is.a.good.puppy.dog',
      },
    ],
    timeUnit: 'm',
    timeSize: 1,
    threshold: [1],
    comparator: COMPARATORS.GREATER_THAN,
  };
  const searchConfiguration: SearchConfigurationType = {
    index: {
      index: {
        id: 'dataset-logs-*-*',
        name: 'All logs',
        timeFieldName: '@timestamp',
        title: 'logs-*-*',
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

  const groupBy = 'host.doggoname';
  const dataView: DataViewBase = {
    title: 'logs-*-*',
    fields: [
      {
        name: 'host.name',
        type: 'string',
        esTypes: ['keyword'],
      },
      {
        name: 'service.name',
        type: 'string',
        esTypes: ['keyword'],
      },
    ],
  };
  const timeFieldName = 'mockedTimeFieldName';
  const timeframe = {
    start: moment().subtract(5, 'minutes').valueOf(),
    end: moment().valueOf(),
  };

  describe('when passed no KQL query', () => {
    const searchBody = getElasticsearchMetricQuery(
      expressionParams,
      timeframe,
      timeFieldName,
      100,
      true,
      searchConfiguration,
      undefined,
      esQueryConfig,
      undefined,
      void 0,
      groupBy
    );
    test('includes a range filter', () => {
      expect(
        searchBody.query!.bool!.filter!.find((filter) => Object.hasOwn(filter!, 'range'))
      ).toBeTruthy();
    });

    test('includes a metric field filter', () => {
      expect(searchBody.aggs!.groupings!.aggs!.currentPeriod).toMatchObject(
        expect.objectContaining({
          aggs: {
            // eslint-disable-next-line @kbn/compat/typescript-naming-convention
            aggregatedValue_A: {
              avg: {
                field: 'system.is.a.good.puppy.dog',
              },
            },
            aggregatedValue: {
              bucket_script: {
                buckets_path: {
                  A: 'aggregatedValue_A',
                },
                script: {
                  source: 'params.A',
                  lang: 'painless',
                },
              },
            },
          },
        })
      );
    });
  });

  describe('when passed a KQL query', () => {
    // This is adapted from a real-world query that previously broke alerts
    // We want to make sure it doesn't override any existing filters
    // https://github.com/elastic/kibana/issues/68492
    const query = 'NOT host.name:dv* and NOT host.name:ts*';
    const currentSearchConfiguration = {
      ...searchConfiguration,
      query: {
        language: 'kuery',
        query,
      },
    };

    const searchBody = getElasticsearchMetricQuery(
      expressionParams,
      timeframe,
      timeFieldName,
      100,
      true,
      currentSearchConfiguration,
      undefined,
      esQueryConfig,
      undefined,
      void 0,
      groupBy
    );
    test('includes a range filter', () => {
      expect(
        searchBody.query!.bool!.filter!.find((filter) => Object.hasOwn(filter!, 'range'))
      ).toBeTruthy();
    });

    test('includes a metric field filter', () => {
      expect(searchBody.query!.bool!.filter).toMatchObject(
        expect.arrayContaining([
          { range: { mockedTimeFieldName: expect.any(Object) } },
          {
            bool: {
              filter: [
                {
                  bool: {
                    must_not: {
                      bool: {
                        should: [{ query_string: { fields: ['host.name'], query: 'dv*' } }],
                        minimum_should_match: 1,
                      },
                    },
                  },
                },
                {
                  bool: {
                    must_not: {
                      bool: {
                        should: [{ query_string: { fields: ['host.name'], query: 'ts*' } }],
                        minimum_should_match: 1,
                      },
                    },
                  },
                },
              ],
            },
          },
        ])
      );
      expect(searchBody.aggs!.groupings!.aggs).toMatchObject(
        expect.objectContaining({
          currentPeriod: {
            filters: {
              filters: {
                all: { range: { mockedTimeFieldName: expect.any(Object) } },
              },
            },
            aggs: {
              // eslint-disable-next-line @kbn/compat/typescript-naming-convention
              aggregatedValue_A: {
                avg: {
                  field: 'system.is.a.good.puppy.dog',
                },
              },
              aggregatedValue: {
                bucket_script: {
                  buckets_path: {
                    A: 'aggregatedValue_A',
                  },
                  script: {
                    source: 'params.A',
                    lang: 'painless',
                  },
                },
              },
            },
          },
        })
      );
    });
  });

  describe('when passed a filter', () => {
    const currentSearchConfiguration = {
      ...searchConfiguration,
      query: {
        language: 'kuery',
        query: '',
      },
      filter: [
        {
          meta: {
            alias: null,
            disabled: false,
            field: 'service.name',
            key: 'service.name',
            negate: false,
            params: {
              query: 'synth-node-2',
            },
            type: 'phrase',
            index: 'dataset-logs-*-*',
          },
          query: {
            match_phrase: {
              'service.name': 'synth-node-2',
            },
          },
        },
      ],
    };

    const searchBody = getElasticsearchMetricQuery(
      expressionParams,
      timeframe,
      timeFieldName,
      100,
      true,
      currentSearchConfiguration,
      undefined,
      esQueryConfig,
      undefined,
      void 0,
      groupBy
    );
    test('includes a range filter', () => {
      expect(
        searchBody.query!.bool!.filter!.find((filter) => Object.hasOwn(filter!, 'range'))
      ).toBeTruthy();
    });

    test('includes a metric field filter', () => {
      expect(searchBody.query!.bool!.filter!).toMatchObject(
        expect.arrayContaining([
          { range: { mockedTimeFieldName: expect.any(Object) } },
          { match_phrase: { 'service.name': 'synth-node-2' } },
        ])
      );
    });
  });

  describe('when passed wildcard KQL query on keyword field', () => {
    const query = 'machine.os.keyword: *win 7*';
    const currentSearchConfiguration = {
      ...searchConfiguration,
      query: {
        language: 'kuery',
        query,
      },
    };

    const searchBody = getElasticsearchMetricQuery(
      expressionParams,
      timeframe,
      timeFieldName,
      100,
      true,
      currentSearchConfiguration,
      {
        ...dataView,
        fields: [
          ...dataView.fields,
          {
            name: 'machine.os.keyword',
            type: 'string',
            esTypes: ['keyword'],
          },
        ],
      },
      esQueryConfig,
      undefined,
      void 0,
      groupBy
    );

    test('uses wildcard query instead of query_string for keyword wildcard KQL', () => {
      expect(searchBody.query!.bool!.filter).toMatchObject(
        expect.arrayContaining([
          {
            bool: {
              should: [
                {
                  wildcard: {
                    'machine.os.keyword': {
                      value: '*win 7*',
                    },
                  },
                },
              ],
              minimum_should_match: 1,
            },
          },
        ])
      );
      expect(JSON.stringify(searchBody.query!.bool!.filter)).not.toContain('query_string');
    });
  });

  describe('when a last_value rule is not grouped', () => {
    test('declares the selector before the scripts that read the value', () => {
      const { aggs } = getElasticsearchMetricQuery(
        {
          ...expressionParams,
          metrics: [{ name: 'A', aggType: Aggregators.LAST_VALUE, field: 'system.disk.used.pct' }],
        },
        timeframe,
        timeFieldName,
        100,
        true,
        searchConfiguration,
        undefined,
        esQueryConfig
      );

      expect(Object.keys(aggs!.all!.aggs.currentPeriod.aggs)).toEqual([
        '_aggregatedValue_A',
        '_aggregatedValue_A_has_value',
        'aggregatedValue_A',
        'aggregatedValue',
      ]);
    });
  });

  describe('when tracking missing groups', () => {
    const lastPeriodEnd = timeframe.end - 60_000;
    const buildQuery = (params: CustomMetricExpressionParams) =>
      getElasticsearchMetricQuery(
        params,
        timeframe,
        timeFieldName,
        100,
        true,
        searchConfiguration,
        undefined,
        esQueryConfig,
        undefined,
        lastPeriodEnd,
        groupBy
      );

    test('counts the current period documents outside currentPeriod for a last_value metric', () => {
      const { aggs } = buildQuery({
        ...expressionParams,
        metrics: [{ name: 'A', aggType: Aggregators.LAST_VALUE, field: 'system.disk.used.pct' }],
      });
      const groupAggs = aggs!.groupings!.aggs;

      expect(groupAggs.currentPeriodDocs).toEqual({
        filter: groupAggs.currentPeriod.filters.filters.all,
      });
      expect(groupAggs.missingGroup.bucket_script.buckets_path.currentPeriod).toBe(
        'currentPeriodDocs>_count'
      );
      expect(groupAggs.newOrRecoveredGroup.bucket_script.buckets_path.currentPeriod).toBe(
        'currentPeriodDocs>_count'
      );
    });

    test('keeps reading the current period bucket for other aggregations', () => {
      const { aggs } = buildQuery(expressionParams);
      const groupAggs = aggs!.groupings!.aggs;

      expect(groupAggs).not.toHaveProperty('currentPeriodDocs');
      expect(groupAggs.missingGroup.bucket_script.buckets_path.currentPeriod).toBe(
        "currentPeriod['all']>_count"
      );
    });
  });
});
