/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type {
  TransformPutTransformRequest,
  AggregationsAggregationContainer,
} from '@elastic/elasticsearch/lib/api/types';
import { ALL_VALUE, is, apmTransactionDurationIndicatorSchema } from '@kbn/slo-schema';
import type { APMTransactionDurationIndicator, SLODefinition } from '../../domain/models';
import { InvalidTransformError } from '../../errors';
import { getElasticsearchQueryOrThrow, getFilterRange, parseIndex } from './common';
import type { RollupTransformContext } from './transform_generator';
import {
  TransformGenerator,
  buildCommonGroupBy,
  buildCommonRuntimeMappings,
  buildIsGoodSliceAgg,
  buildRollupTransform,
  getIndicatorDataView,
} from './transform_generator';

export const generateApmTransactionDurationTransform = async (
  slo: SLODefinition,
  ctx: RollupTransformContext
): Promise<TransformPutTransformRequest> => {
  if (!is(apmTransactionDurationIndicatorSchema, slo.indicator)) {
    throw new InvalidTransformError(`Cannot handle SLO of indicator type: ${slo.indicator.type}`);
  }

  return buildRollupTransform(slo, ctx, {
    source: await buildSource(slo, slo.indicator, ctx),
    groupBy: buildGroupBy(slo, slo.indicator),
    aggregations: buildAggregations(slo, slo.indicator),
    syncFallbackField: '@timestamp',
  });
};

const buildGroupBy = (slo: SLODefinition, indicator: APMTransactionDurationIndicator) => {
  // These groupBy fields must match the fields from the source query, otherwise
  // the transform will create permutations for each value present in the source.
  // E.g. if environment is not specified in the source query, but we include it in the groupBy,
  // we'll output documents for each environment value
  const extraGroupByFields = {
    ...(indicator.params.service !== ALL_VALUE && {
      'service.name': { terms: { field: 'service.name' } },
    }),
    ...(indicator.params.environment !== ALL_VALUE && {
      'service.environment': { terms: { field: 'service.environment' } },
    }),
    ...(indicator.params.transactionName !== ALL_VALUE && {
      'transaction.name': { terms: { field: 'transaction.name' } },
    }),
    ...(indicator.params.transactionType !== ALL_VALUE && {
      'transaction.type': { terms: { field: 'transaction.type' } },
    }),
  };

  return buildCommonGroupBy(slo, '@timestamp', extraGroupByFields);
};

const buildSource = async (
  slo: SLODefinition,
  indicator: APMTransactionDurationIndicator,
  ctx: RollupTransformContext
) => {
  const queryFilter: estypes.QueryDslQueryContainer[] = [
    getFilterRange(slo, '@timestamp', ctx.isServerless),
  ];

  if (indicator.params.service !== ALL_VALUE) {
    queryFilter.push({
      match: {
        'service.name': indicator.params.service,
      },
    });
  }

  if (indicator.params.environment !== ALL_VALUE) {
    queryFilter.push({
      match: {
        'service.environment': indicator.params.environment,
      },
    });
  }

  if (indicator.params.transactionName !== ALL_VALUE) {
    queryFilter.push({
      match: {
        'transaction.name': indicator.params.transactionName,
      },
    });
  }

  if (indicator.params.transactionType !== ALL_VALUE) {
    queryFilter.push({
      match: {
        'transaction.type': indicator.params.transactionType,
      },
    });
  }
  const dataView = await getIndicatorDataView(ctx.dataViewsService, indicator.params.dataViewId);

  if (!!indicator.params.filter) {
    queryFilter.push(getElasticsearchQueryOrThrow(indicator.params.filter, dataView));
  }

  return {
    index: parseIndex(indicator.params.index),
    runtime_mappings: buildCommonRuntimeMappings(dataView),
    query: {
      bool: {
        filter: [
          { terms: { 'processor.event': ['metric'] } },
          { term: { 'metricset.name': 'transaction' } },
          { exists: { field: 'transaction.duration.histogram' } },
          ...queryFilter,
        ],
      },
    },
  };
};

const buildAggregations = (
  slo: SLODefinition,
  indicator: APMTransactionDurationIndicator
): Record<string, AggregationsAggregationContainer> => {
  // threshold is in ms (milliseconds), but apm data is stored in us (microseconds)
  const truncatedThreshold = Math.trunc(indicator.params.threshold * 1000);

  return {
    _numerator: {
      range: {
        field: 'transaction.duration.histogram',
        keyed: true,
        ranges: [
          {
            to: truncatedThreshold,
            key: 'target',
          },
        ],
      },
    },
    'slo.numerator': {
      bucket_script: {
        buckets_path: {
          numerator: `_numerator['target']>_count`,
        },
        script: 'params.numerator',
      },
    },
    'slo.denominator': {
      value_count: {
        field: 'transaction.duration.histogram',
      },
    },
    ...buildIsGoodSliceAgg(slo, {
      goodEventsPath: 'slo.numerator.value',
      totalEventsPath: 'slo.denominator.value',
    }),
  };
};

export class ApmTransactionDurationTransformGenerator extends TransformGenerator {
  public getTransformParams(slo: SLODefinition): Promise<TransformPutTransformRequest> {
    return generateApmTransactionDurationTransform(slo, this.ctx);
  }
}
