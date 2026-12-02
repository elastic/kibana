/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fromKueryExpression, toElasticsearchQuery } from '@kbn/es-query';
import type { DataViewBase, DslQuery } from '@kbn/es-query';
import { isEmpty } from 'lodash';
import type { CustomThresholdExpressionMetric } from '../../../../../common/custom_threshold_rule/types';
import { Aggregators } from '../../../../../common/custom_threshold_rule/types';
import {
  createLastValueAggBucket,
  createLastValueAggBucketScript,
  createLastValueAggBucketSelector,
} from './create_last_value_aggregation';
import { createRateAggsBuckets, createRateAggsBucketScript } from './create_rate_aggregation';

const FILTERED_METRIC_AGG_NAME = 'filtered_metric';

const getMetricFilterQuery = (
  { filter }: CustomThresholdExpressionMetric,
  dataView?: DataViewBase
): DslQuery | undefined =>
  filter ? toElasticsearchQuery(fromKueryExpression(filter), dataView) : undefined;

export const createCustomMetricsAggregations = (
  id: string,
  customMetrics: CustomThresholdExpressionMetric[],
  currentTimeFrame: { start: number; end: number },
  timeFieldName: string,
  equation?: string,
  dataView?: DataViewBase
) => {
  const bucketsPath: { [id: string]: string } = {};
  const metricAggregations = customMetrics.reduce((acc, metric) => {
    const key = `${id}_${metric.name}`;
    const aggregation: Aggregators = metric.aggType;
    const filterQuery = getMetricFilterQuery(metric, dataView);

    // Nests the metric aggregation under a filter aggregation when the metric has a KQL filter
    const withMetricFilter = (metricAggregation: Record<string, unknown>) => {
      if (!filterQuery) {
        bucketsPath[metric.name] = key;
        return { [key]: metricAggregation };
      }
      bucketsPath[metric.name] = `${key}>${FILTERED_METRIC_AGG_NAME}`;
      return {
        [key]: {
          filter: filterQuery,
          aggs: { [FILTERED_METRIC_AGG_NAME]: metricAggregation },
        },
      };
    };

    if (aggregation === 'count') {
      bucketsPath[metric.name] = `${key}>_count`;
      return {
        ...acc,
        [key]: {
          filter: filterQuery ?? { match_all: {} },
        },
      };
    }
    if (aggregation === Aggregators.MED) {
      return {
        ...acc,
        ...withMetricFilter({
          percentiles: {
            field: metric.field,
            percents: [50],
            keyed: true,
          },
        }),
      };
    }

    if (aggregation === Aggregators.P95 || aggregation === Aggregators.P99) {
      return {
        ...acc,
        ...withMetricFilter({
          percentiles: {
            field: metric.field,
            percents: [aggregation === Aggregators.P95 ? 95 : 99],
            keyed: true,
          },
        }),
      };
    }

    if (aggregation === Aggregators.RATE) {
      bucketsPath[metric.name] = key;
      return {
        ...acc,
        ...createRateAggsBuckets(
          currentTimeFrame,
          key,
          timeFieldName,
          metric.field || '',
          filterQuery
        ),
        ...createRateAggsBucketScript(currentTimeFrame, key),
      };
    }

    if (aggregation === Aggregators.LAST_VALUE) {
      bucketsPath[metric.name] = key;
      return metric.field
        ? {
            ...acc,
            ...createLastValueAggBucket(key, timeFieldName, metric.field, filterQuery),
            // Elasticsearch runs independent pipeline aggregations in declaration order, so the selector must come before the script
            ...createLastValueAggBucketSelector(key),
            ...createLastValueAggBucketScript(key, metric.field),
          }
        : {
            ...acc,
          };
    }

    if (aggregation && metric.field) {
      return {
        ...acc,
        ...withMetricFilter({ [aggregation]: { field: metric.field } }),
      };
    }

    return acc;
  }, {});

  if (isEmpty(metricAggregations)) {
    return {};
  }

  return {
    ...metricAggregations,
    [id]: {
      bucket_script: {
        buckets_path: bucketsPath,
        script: {
          source: convertEquationToPainless(bucketsPath, equation),
          lang: 'painless',
        },
      },
    },
  };
};

const convertEquationToPainless = (bucketsPath: { [id: string]: string }, equation?: string) => {
  const workingEquation = equation || Object.keys(bucketsPath).join(' + ');
  return Object.keys(bucketsPath).reduce((acc, key) => {
    return acc.replaceAll(key, `params.${key}`);
  }, workingEquation);
};
