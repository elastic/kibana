/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginInitializerContext } from '@kbn/core/public';
import { ChangeHistoryInsightsPublicPlugin } from './plugin';

export function plugin(_initializerContext: PluginInitializerContext) {
  return new ChangeHistoryInsightsPublicPlugin();
}

export type {
  ChangeHistoryInsightsDataProps,
  ChangeHistoryInsightsFetchProps,
  ChangeHistoryInsightsProps,
  ChangeHistoryInsightsPublicSetup,
  ChangeHistoryInsightsPublicStart,
  GetInsightsParams,
} from './types';
export type {
  InsufficientDataReason,
  MetricComparison,
  MetricComparisonDirection,
  MetricComparisonVerdict,
  ObjectInsightsResponse,
  VersionFieldChange,
  VersionInsight,
} from '../common';
