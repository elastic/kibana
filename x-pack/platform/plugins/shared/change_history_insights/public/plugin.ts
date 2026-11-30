/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppMountParameters, CoreSetup, CoreStart, Plugin } from '@kbn/core/public';
import { DEFAULT_APP_CATEGORIES } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { CHANGE_HISTORY_INSIGHTS_APP_ID } from '../common';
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
    core: CoreSetup<ChangeHistoryInsightsPublicStartDependencies, ChangeHistoryInsightsPublicStart>,
    _deps: ChangeHistoryInsightsPublicSetupDependencies
  ): ChangeHistoryInsightsPublicSetup {
    core.application.register({
      id: CHANGE_HISTORY_INSIGHTS_APP_ID,
      title: i18n.translate('xpack.changeHistoryInsights.appTitle', {
        defaultMessage: 'Change History Insights',
      }),
      category: DEFAULT_APP_CATEGORIES.management,
      visibleIn: [],
      mount: async (params: AppMountParameters) => {
        const [[coreStart], { renderApp }] = await Promise.all([
          core.getStartServices(),
          import('./application'),
        ]);
        return renderApp(coreStart, params);
      },
    });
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
