/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TransformPutTransformRequest } from '@elastic/elasticsearch/lib/api/types';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { HistogramIndicator } from '@kbn/slo-schema';
import { is, histogramIndicatorSchema } from '@kbn/slo-schema';
import type { SLODefinition } from '../../domain/models';
import { InvalidTransformError } from '../../errors';
import { GetHistogramIndicatorAggregation } from '../aggregations';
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

export const generateHistogramTransform = async (
  slo: SLODefinition,
  ctx: RollupTransformContext
): Promise<TransformPutTransformRequest> => {
  if (!is(histogramIndicatorSchema, slo.indicator)) {
    throw new InvalidTransformError(`Cannot handle SLO of indicator type: ${slo.indicator.type}`);
  }

  const dataView = await getIndicatorDataView(
    ctx.dataViewsService,
    slo.indicator.params.dataViewId
  );

  return buildRollupTransform(slo, ctx, {
    source: buildSource(slo, slo.indicator, dataView, ctx),
    groupBy: buildCommonGroupBy(slo, slo.indicator.params.timestampField),
    aggregations: buildAggregations(slo, slo.indicator, dataView),
    syncFallbackField: slo.indicator.params.timestampField,
  });
};

const buildSource = (
  slo: SLODefinition,
  indicator: HistogramIndicator,
  dataView: DataView | undefined,
  ctx: RollupTransformContext
) => {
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

const buildAggregations = (
  slo: SLODefinition,
  indicator: HistogramIndicator,
  dataView: DataView | undefined
) => {
  const getHistogramIndicatorAggregations = new GetHistogramIndicatorAggregation(
    indicator,
    dataView
  );

  return {
    ...getHistogramIndicatorAggregations.execute({
      type: 'good',
      aggregationKey: 'slo.numerator',
    }),
    ...getHistogramIndicatorAggregations.execute({
      type: 'total',
      aggregationKey: 'slo.denominator',
    }),
    ...buildIsGoodSliceAgg(slo, {
      goodEventsPath: 'slo.numerator>value',
      totalEventsPath: 'slo.denominator>value',
    }),
  };
};

export class HistogramTransformGenerator extends TransformGenerator {
  public getTransformParams(slo: SLODefinition): Promise<TransformPutTransformRequest> {
    return generateHistogramTransform(slo, this.ctx);
  }
}
