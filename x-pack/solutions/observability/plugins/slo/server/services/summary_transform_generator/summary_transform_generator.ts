/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TransformPutTransformRequest } from '@elastic/elasticsearch/lib/api/types';
import { PROJECT_ROUTING_ORIGIN } from '@kbn/cps-server-utils';
import type { SLODefinition } from '../../domain/models';
import { generateSummaryTransformForOccurrences } from './generators/occurrences';
import { generateSummaryTransformForTimeslicesAndCalendarAligned } from './generators/timeslices_calendar_aligned';
import { generateSummaryTransformForTimeslicesAndRolling } from './generators/timeslices_rolling';

export const generateSummaryTransform = (
  slo: SLODefinition,
  { isServerless, isCpsAvailable }: { isServerless: boolean; isCpsAvailable: boolean }
): TransformPutTransformRequest => {
  const result = generateForBudgetingMethod(slo);

  return isServerless && isCpsAvailable
    ? { ...result, source: { ...result.source, project_routing: PROJECT_ROUTING_ORIGIN } }
    : result;
};

const generateForBudgetingMethod = (slo: SLODefinition): TransformPutTransformRequest => {
  if (slo.budgetingMethod === 'occurrences') {
    return generateSummaryTransformForOccurrences(slo);
  }
  if (slo.budgetingMethod === 'timeslices' && slo.timeWindow.type === 'rolling') {
    return generateSummaryTransformForTimeslicesAndRolling(slo);
  }
  if (slo.budgetingMethod === 'timeslices' && slo.timeWindow.type === 'calendarAligned') {
    return generateSummaryTransformForTimeslicesAndCalendarAligned(slo);
  }
  throw new Error('Not supported SLO');
};
