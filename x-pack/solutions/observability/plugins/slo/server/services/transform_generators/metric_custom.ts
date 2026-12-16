/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TransformPutTransformRequest } from '@elastic/elasticsearch/lib/api/types';
import type { DataView } from '@kbn/data-views-plugin/common';
import { is, metricCustomIndicatorSchema } from '@kbn/slo-schema';
import { INVALID_EQUATION_REGEX } from '../../../common/constants';
import type { MetricCustomIndicator, SLODefinition } from '../../domain/models';
import { InvalidTransformError } from '../../errors';
import { GetCustomMetricIndicatorAggregation } from '../aggregations';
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

export const generateMetricCustomTransform = async (
  slo: SLODefinition,
  ctx: RollupTransformContext
): Promise<TransformPutTransformRequest> => {
  if (!is(metricCustomIndicatorSchema, slo.indicator)) {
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
  indicator: MetricCustomIndicator,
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
  indicator: MetricCustomIndicator,
  dataView: DataView | undefined
) => {
  if (indicator.params.good.equation.match(INVALID_EQUATION_REGEX)) {
    throw new Error(`Invalid equation: ${indicator.params.good.equation}`);
  }

  if (indicator.params.total.equation.match(INVALID_EQUATION_REGEX)) {
    throw new Error(`Invalid equation: ${indicator.params.total.equation}`);
  }

  const getCustomMetricIndicatorAggregation = new GetCustomMetricIndicatorAggregation(
    indicator,
    dataView
  );
  return {
    ...getCustomMetricIndicatorAggregation.execute({
      type: 'good',
      aggregationKey: 'slo.numerator',
    }),
    ...getCustomMetricIndicatorAggregation.execute({
      type: 'total',
      aggregationKey: 'slo.denominator',
    }),
    ...buildIsGoodSliceAgg(slo, {
      goodEventsPath: 'slo.numerator>value',
      totalEventsPath: 'slo.denominator>value',
    }),
  };
};

export class MetricCustomTransformGenerator extends TransformGenerator {
  public getTransformParams(slo: SLODefinition): Promise<TransformPutTransformRequest> {
    return generateMetricCustomTransform(slo, this.ctx);
  }
}
