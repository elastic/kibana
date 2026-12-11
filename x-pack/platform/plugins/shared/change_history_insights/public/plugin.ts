/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, CoreStart, Plugin } from '@kbn/core/public';
import { fetchObjectInsights } from './api/insights_client';
import { createLazyChangeHistoryInsights } from './components/lazy_change_history_insights';
import type {
  ChangeHistoryInsightsPublicSetup,
  ChangeHistoryInsightsPublicSetupDependencies,
  ChangeHistoryInsightsPublicStart,
  ChangeHistoryInsightsPublicStartDependencies,
} from './types';

export class ChangeHistoryInsightsPublicPlugin implements Plugin<
  ChangeHistoryInsightsPublicSetup,
  ChangeHistoryInsightsPublicStart,
  ChangeHistoryInsightsPublicSetupDependencies,
  ChangeHistoryInsightsPublicStartDependencies
> {
  setup(
    _core: CoreSetup<
      ChangeHistoryInsightsPublicStartDependencies,
      ChangeHistoryInsightsPublicStart
    >,
    _deps: ChangeHistoryInsightsPublicSetupDependencies
  ): ChangeHistoryInsightsPublicSetup {
    return {};
  }

  start(
    { http }: CoreStart,
    _deps: ChangeHistoryInsightsPublicStartDependencies
  ): ChangeHistoryInsightsPublicStart {
    return {
      ChangeHistoryInsights: createLazyChangeHistoryInsights(http),
      getInsights: (params) => fetchObjectInsights(http, params),
    };
  }

  stop() {}
}
