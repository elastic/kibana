/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { filter, take, type Subscription } from 'rxjs';
import type {
  CoreSetup,
  CoreStart,
  Logger,
  Plugin,
  PluginInitializerContext,
} from '@kbn/core/server';
import { NIGHTSHIFT_ENABLED_FLAG } from '@kbn/nightshift-shared';
import { pageContextAttachmentType } from './agent_builder/page_context_attachment_type';
import { registerNightshiftFeature } from './register_feature';
import { registerNightshiftInferenceFeatures } from './register_inference_features';
import type {
  NightshiftServerSetup,
  NightshiftServerSetupDependencies,
  NightshiftServerStart,
  NightshiftServerStartDependencies,
} from './types';

export class NightshiftServerPlugin implements Plugin<
  NightshiftServerSetup,
  NightshiftServerStart,
  NightshiftServerSetupDependencies,
  NightshiftServerStartDependencies
> {
  private readonly logger: Logger;
  private inferenceFeaturesSubscription?: Subscription;

  constructor(context: PluginInitializerContext) {
    this.logger = context.logger.get();
  }

  public setup(
    _core: CoreSetup<NightshiftServerStartDependencies, NightshiftServerStart>,
    plugins: NightshiftServerSetupDependencies
  ): NightshiftServerSetup {
    registerNightshiftFeature(plugins.features);
    plugins.agentBuilder?.attachments.registerType(pageContextAttachmentType);
    return {};
  }

  public start(core: CoreStart, plugins: NightshiftServerStartDependencies): NightshiftServerStart {
    const { searchInferenceEndpoints } = plugins;
    if (searchInferenceEndpoints) {
      // The Feature settings page lists the Nightshift models once Nightshift is enabled.
      this.inferenceFeaturesSubscription = core.featureFlags
        .getBooleanValue$(NIGHTSHIFT_ENABLED_FLAG, false)
        .pipe(filter(Boolean), take(1))
        .subscribe(() =>
          registerNightshiftInferenceFeatures(searchInferenceEndpoints.features, this.logger)
        );
    }
    return {};
  }

  public stop() {
    this.inferenceFeaturesSubscription?.unsubscribe();
  }
}
