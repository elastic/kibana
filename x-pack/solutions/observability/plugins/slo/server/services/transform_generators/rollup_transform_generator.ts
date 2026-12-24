/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TransformPutTransformRequest } from '@elastic/elasticsearch/lib/api/types';
import type { IndicatorTypes, SLODefinition } from '../../domain/models';
import { generateApmTransactionDurationTransform } from './apm_transaction_duration';
import { generateApmTransactionErrorRateTransform } from './apm_transaction_error_rate';
import { generateHistogramTransform } from './histogram';
import { generateKQLCustomTransform } from './kql_custom';
import { generateMetricCustomTransform } from './metric_custom';
import { generateSyntheticsAvailabilityTransform } from './synthetics_availability';
import { generateTimesliceMetricTransform } from './timeslice_metric';
import type { RollupTransformContext } from './transform_generator';

type RollupTransformFn = (
  slo: SLODefinition,
  ctx: RollupTransformContext
) => Promise<TransformPutTransformRequest>;

const rollupTransformGenerators: Record<IndicatorTypes, RollupTransformFn> = {
  'sli.apm.transactionDuration': generateApmTransactionDurationTransform,
  'sli.apm.transactionErrorRate': generateApmTransactionErrorRateTransform,
  'sli.synthetics.availability': generateSyntheticsAvailabilityTransform,
  'sli.kql.custom': generateKQLCustomTransform,
  'sli.metric.custom': generateMetricCustomTransform,
  'sli.histogram.custom': generateHistogramTransform,
  'sli.metric.timeslice': generateTimesliceMetricTransform,
};

export const generateRollupTransform = (
  slo: SLODefinition,
  ctx: RollupTransformContext
): Promise<TransformPutTransformRequest> => rollupTransformGenerators[slo.indicator.type](slo, ctx);
