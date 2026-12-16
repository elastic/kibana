/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TransformPutTransformRequest } from '@elastic/elasticsearch/lib/api/types';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { TimesliceMetricIndicator } from '@kbn/slo-schema';
import {
  timesliceMetricComparatorMapping,
  is,
  timesliceMetricIndicatorSchema,
} from '@kbn/slo-schema';
import { INVALID_EQUATION_REGEX } from '../../../common/constants';
import type { SLODefinition } from '../../domain/models';
import { InvalidTransformError } from '../../errors';
import { GetTimesliceMetricIndicatorAggregation } from '../aggregations';
import { getElasticsearchQueryOrThrow, getFilterRange, parseIndex } from './common';
import type { RollupTransformContext } from './transform_generator';
import {
  TransformGenerator,
  buildCommonGroupBy,
  buildCommonRuntimeMappings,
  buildRollupTransform,
  getIndicatorDataView,
} from './transform_generator';

export const generateTimesliceMetricTransform = async (
  slo: SLODefinition,
  ctx: RollupTransformContext
): Promise<TransformPutTransformRequest> => {
  if (!is(timesliceMetricIndicatorSchema, slo.indicator)) {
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
  indicator: TimesliceMetricIndicator,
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
  indicator: TimesliceMetricIndicator,
  dataView: DataView | undefined
) => {
  if (indicator.params.metric.equation.match(INVALID_EQUATION_REGEX)) {
    throw new Error(`Invalid equation: ${indicator.params.metric.equation}`);
  }

  if (slo.budgetingMethod !== 'timeslices') {
    throw new Error('The sli.metric.timeslice indicator MUST have a timeslice budgeting method.');
  }

  const getIndicatorAggregation = new GetTimesliceMetricIndicatorAggregation(indicator, dataView);
  const comparator = timesliceMetricComparatorMapping[indicator.params.metric.comparator];
  return {
    ...getIndicatorAggregation.execute('_metric'),
    'slo.numerator': {
      bucket_script: {
        buckets_path: { value: '_metric>value' },
        script: {
          source: `params.value ${comparator} params.threshold ? 1 : 0`,
          params: { threshold: indicator.params.metric.threshold },
        },
      },
    },
    'slo.denominator': {
      bucket_script: {
        buckets_path: {},
        script: '1',
      },
    },
    'slo.isGoodSlice': {
      bucket_script: {
        buckets_path: {
          goodEvents: 'slo.numerator>value',
        },
        script: `params.goodEvents == 1 ? 1 : 0`,
      },
    },
  };
};

export class TimesliceMetricTransformGenerator extends TransformGenerator {
  public getTransformParams(slo: SLODefinition): Promise<TransformPutTransformRequest> {
    return generateTimesliceMetricTransform(slo, this.ctx);
  }
}
