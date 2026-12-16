/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { TransformPutTransformRequest } from '@elastic/elasticsearch/lib/api/types';
import { ALL_VALUE, is, apmTransactionErrorRateIndicatorSchema } from '@kbn/slo-schema';
import type { APMTransactionErrorRateIndicator, SLODefinition } from '../../domain/models';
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

export const generateApmTransactionErrorRateTransform = async (
  slo: SLODefinition,
  ctx: RollupTransformContext
): Promise<TransformPutTransformRequest> => {
  if (!is(apmTransactionErrorRateIndicatorSchema, slo.indicator)) {
    throw new InvalidTransformError(`Cannot handle SLO of indicator type: ${slo.indicator.type}`);
  }

  return buildRollupTransform(slo, ctx, {
    source: await buildSource(slo, slo.indicator, ctx),
    groupBy: buildGroupBy(slo, slo.indicator),
    aggregations: buildAggregations(slo),
    syncFallbackField: '@timestamp',
  });
};

const buildGroupBy = (slo: SLODefinition, indicator: APMTransactionErrorRateIndicator) => {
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
  indicator: APMTransactionErrorRateIndicator,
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

  if (indicator.params.filter) {
    queryFilter.push(getElasticsearchQueryOrThrow(indicator.params.filter, dataView));
  }

  return {
    index: parseIndex(indicator.params.index),
    runtime_mappings: buildCommonRuntimeMappings(dataView),
    query: {
      bool: {
        filter: [
          { term: { 'metricset.name': 'transaction' } },
          { terms: { 'event.outcome': ['success', 'failure'] } },
          ...queryFilter,
        ],
      },
    },
  };
};

const buildAggregations = (slo: SLODefinition) => {
  return {
    'slo.numerator': {
      filter: {
        bool: {
          should: {
            match: {
              'event.outcome': 'success',
            },
          },
        },
      },
    },
    'slo.denominator': {
      filter: {
        match_all: {},
      },
    },
    ...buildIsGoodSliceAgg(slo, {
      goodEventsPath: 'slo.numerator>_count',
      totalEventsPath: 'slo.denominator>_count',
    }),
  };
};

export class ApmTransactionErrorRateTransformGenerator extends TransformGenerator {
  public getTransformParams(slo: SLODefinition): Promise<TransformPutTransformRequest> {
    return generateApmTransactionErrorRateTransform(slo, this.ctx);
  }
}
