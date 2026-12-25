/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Subscription } from 'rxjs';
import type { CoreSetup, CoreStart, Plugin } from '@kbn/core/public';
import type { ApmSourceAccessPluginStart } from '@kbn/apm-sources-access-plugin/public';
import type { DataViewsPublicPluginStart } from '@kbn/data-views-plugin/public';
import {
  createApmContextService,
  createLogsContextService,
  type ObservabilityIndexes,
} from '@kbn/discover-utils';
import type { LensPublicSetup } from '@kbn/lens-plugin/public';
import type { LogsDataAccessPluginStart } from '@kbn/logs-data-access-plugin/public';
import { EXEMPLARS_FEATURE_FLAG, EXEMPLARS_SOLUTION_IDS } from './constants';
import { createExemplarsOverlayProvider } from './exemplars_overlay_provider';
import { createMetricsExemplarsTelemetry, registerMetricsExemplarsEbtEvents } from './telemetry';
import type { Exemplar } from './types';

export interface MetricsExemplarsSetupDependencies {
  lens: LensPublicSetup;
}

export interface MetricsExemplarsStartDependencies {
  dataViews: DataViewsPublicPluginStart;
  apmSourcesAccess?: ApmSourceAccessPluginStart;
  logsDataAccess?: LogsDataAccessPluginStart;
}

/** Index patterns the traces overview in the flyout queries for the trace, its errors and its logs. */
const loadObservabilityIndexes = async ({
  apmSourcesAccess,
  logsDataAccess,
}: MetricsExemplarsStartDependencies): Promise<ObservabilityIndexes> => {
  const [apmContextService, logsContextService] = await Promise.all([
    createApmContextService({ apmSourcesAccess }),
    createLogsContextService({ logsDataAccess }),
  ]);
  return {
    apm: {
      traces: apmContextService.tracesService.getAllTracesIndexPattern(),
      errors: apmContextService.errorsService.getErrorsIndexPattern(),
    },
    logs: logsContextService.getAllLogsIndexPattern(),
  };
};

export class MetricsExemplarsPlugin implements Plugin<
  void,
  void,
  MetricsExemplarsSetupDependencies,
  MetricsExemplarsStartDependencies
> {
  private coreStart?: CoreStart;
  private startDeps?: MetricsExemplarsStartDependencies;
  private isFeatureFlagEnabled = false;
  private featureFlagSubscription?: Subscription;

  public setup(core: CoreSetup, { lens }: MetricsExemplarsSetupDependencies) {
    registerMetricsExemplarsEbtEvents(core.analytics);
    lens.registerXYOverlayProvider(
      createExemplarsOverlayProvider({
        isEnabled: () => this.isExemplarsEnabled(),
        onExemplarClick: (exemplar) => {
          void this.openExemplarFlyout(exemplar);
        },
        telemetry: createMetricsExemplarsTelemetry(core.analytics),
      })
    );
  }

  public start(core: CoreStart, deps: MetricsExemplarsStartDependencies) {
    this.coreStart = core;
    this.startDeps = deps;
    this.featureFlagSubscription = core.featureFlags
      .getBooleanValue$(EXEMPLARS_FEATURE_FLAG, false)
      .subscribe((enabled) => {
        this.isFeatureFlagEnabled = enabled;
      });
  }

  public stop() {
    this.featureFlagSubscription?.unsubscribe();
  }

  /** Exemplars are behind a feature flag and only drawn in the Observability solution. */
  private isExemplarsEnabled(): boolean {
    return (
      this.isFeatureFlagEnabled &&
      EXEMPLARS_SOLUTION_IDS.includes(this.coreStart?.chrome.getActiveSolutionNavId() ?? '')
    );
  }

  private async openExemplarFlyout(exemplar: Exemplar) {
    if (!this.coreStart || !this.startDeps) {
      return;
    }
    const [indexes, { openExemplarFlyout }] = await Promise.all([
      loadObservabilityIndexes(this.startDeps),
      import('./exemplar_flyout'),
    ]);
    openExemplarFlyout(this.coreStart, exemplar, indexes, this.startDeps.dataViews);
  }
}
