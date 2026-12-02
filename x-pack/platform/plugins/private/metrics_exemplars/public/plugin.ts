/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Subscription } from 'rxjs';
import type { CoreSetup, CoreStart, Plugin } from '@kbn/core/public';
import type { LensPublicSetup } from '@kbn/lens-plugin/public';
import { EXEMPLARS_FEATURE_FLAG } from './constants';
import { createExemplarsOverlayProvider } from './exemplars_overlay_provider';
import type { Exemplar } from './types';

export interface MetricsExemplarsSetupDependencies {
  lens: LensPublicSetup;
}

export class MetricsExemplarsPlugin implements Plugin<
  void,
  void,
  MetricsExemplarsSetupDependencies
> {
  private coreStart?: CoreStart;
  private isFeatureFlagEnabled = false;
  private featureFlagSubscription?: Subscription;

  public setup(_core: CoreSetup, { lens }: MetricsExemplarsSetupDependencies) {
    lens.registerXYOverlayProvider(
      createExemplarsOverlayProvider({
        isEnabled: () => this.isExemplarsEnabled(),
        onExemplarClick: (exemplar) => {
          void this.openExemplarFlyout(exemplar);
        },
      })
    );
  }

  public start(core: CoreStart) {
    this.coreStart = core;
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
    return this.isFeatureFlagEnabled && this.coreStart?.chrome.getActiveSolutionNavId() === 'oblt';
  }

  private async openExemplarFlyout(exemplar: Exemplar) {
    if (!this.coreStart) {
      return;
    }
    const { openExemplarFlyout } = await import('./exemplar_flyout');
    openExemplarFlyout(this.coreStart, exemplar);
  }
}
