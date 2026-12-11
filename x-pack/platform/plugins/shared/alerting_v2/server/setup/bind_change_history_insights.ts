/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { OnSetup, PluginSetup } from '@kbn/core-di';
import { CoreStart } from '@kbn/core-di-server';
import type { ContainerModuleLoadOptions } from 'inversify';
import { resolveRequestScoped } from '../agent_builder/resolve_request_scoped';
import { createAlertingInsightsProvider } from '../lib/change_history_insights/create_alerting_insights_provider';
import { RulesClient } from '../lib/rules_client';
import { EsServiceInternalToken } from '../lib/services/es_service/tokens';
import type { AlertingServerSetupDependencies } from '../types';

type ChangeHistoryInsightsSetup = NonNullable<
  AlertingServerSetupDependencies['changeHistoryInsights']
>;

export function bindChangeHistoryInsights({ bind }: ContainerModuleLoadOptions) {
  bind(OnSetup).toConstantValue((container) => {
    const token = PluginSetup<ChangeHistoryInsightsSetup>('changeHistoryInsights');
    if (!container.isBound(token)) {
      return;
    }

    container.get(token).registerProvider(
      createAlertingInsightsProvider({
        getRulesClient: (request) =>
          resolveRequestScoped(container.get(CoreStart('injection')), request, RulesClient),
        getInternalEsClient: () => container.get(EsServiceInternalToken),
      })
    );
  });
}
