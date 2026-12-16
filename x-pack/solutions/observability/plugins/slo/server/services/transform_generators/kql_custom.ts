/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TransformPutTransformRequest } from '@elastic/elasticsearch/lib/api/types';
import { is, kqlCustomIndicatorSchema } from '@kbn/slo-schema';
import type { KQLCustomIndicator, SLODefinition } from '../../domain/models';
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

export const generateKQLCustomTransform = async (
  slo: SLODefinition,
  ctx: RollupTransformContext
): Promise<TransformPutTransformRequest> => {
  if (!is(kqlCustomIndicatorSchema, slo.indicator)) {
    throw new InvalidTransformError(`Cannot handle SLO of indicator type: ${slo.indicator.type}`);
  }

  return buildRollupTransform(slo, ctx, {
    source: await buildSource(slo, slo.indicator, ctx),
    groupBy: buildCommonGroupBy(slo, slo.indicator.params.timestampField),
    aggregations: buildAggregations(slo, slo.indicator),
    syncFallbackField: slo.indicator.params.timestampField,
  });
};

const buildSource = async (
  slo: SLODefinition,
  indicator: KQLCustomIndicator,
  ctx: RollupTransformContext
) => {
  const dataView = await getIndicatorDataView(ctx.dataViewsService, indicator.params.dataViewId);
  return {
    index: parseIndex(indicator.params.index),
    runtime_mappings: buildCommonRuntimeMappings(dataView),
    query: {
      bool: {
        filter: [
          getFilterRange(slo, indicator.params.timestampField, ctx.isServerless),
          getElasticsearchQueryOrThrow(indicator.params.filter, dataView),
        ],
      },
    },
  };
};

const buildAggregations = (slo: SLODefinition, indicator: KQLCustomIndicator) => {
  const numerator = getElasticsearchQueryOrThrow(indicator.params.good);
  const denominator = getElasticsearchQueryOrThrow(indicator.params.total);

  return {
    'slo.numerator': {
      filter: numerator,
    },
    'slo.denominator': {
      filter: denominator,
    },
    ...buildIsGoodSliceAgg(slo, {
      goodEventsPath: 'slo.numerator>_count',
      totalEventsPath: 'slo.denominator>_count',
    }),
  };
};

export class KQLCustomTransformGenerator extends TransformGenerator {
  public getTransformParams(slo: SLODefinition): Promise<TransformPutTransformRequest> {
    return generateKQLCustomTransform(slo, this.ctx);
  }
}
