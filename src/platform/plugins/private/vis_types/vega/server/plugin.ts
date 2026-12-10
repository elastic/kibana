/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { distinctUntilChanged, type Subscription } from 'rxjs';
import type {
  PluginInitializerContext,
  CoreSetup,
  CoreStart,
  Logger,
  Plugin,
} from '@kbn/core/server';
import type { UsageCounter } from '@kbn/usage-collection-plugin/server';
import { VEGA_EMBEDDABLE_TYPE, VEGA_VIS_NAME } from '@kbn/vega-constants';
import { getLegacyVegaReplacementPanel } from '@kbn/vega-utils';
import { getLegacyReferencePanelToSave } from '@kbn/visualizations-plugin/common';
import type {
  VisTypeVegaPluginSetupDependencies,
  VisTypeVegaPluginSetup,
  VisTypeVegaPluginStart,
} from './types';
import { getVegaEmbeddableSchema, type VegaByValueState } from './embeddable/schema';
import { getTransforms } from './embeddable/transforms';
import { vegaLibraryItemSavedObjectType } from './vega_saved_object';
import { registerRoutes } from './api/register_routes';
import {
  LEGACY_VEGA_PANEL_REPLACEMENT_DEFAULT,
  LEGACY_VEGA_PANEL_REPLACEMENT_FEATURE_FLAG,
} from './legacy_vega_panel_replacement/constants';

export class VisTypeVegaPlugin implements Plugin<VisTypeVegaPluginSetup, VisTypeVegaPluginStart> {
  private readonly logger: Logger;
  private apiUsageCounter?: UsageCounter;
  private legacyVegaPanelReplacementEnabled = LEGACY_VEGA_PANEL_REPLACEMENT_DEFAULT;
  private legacyVegaPanelReplacementSubscription?: Subscription;

  constructor(initializerContext: PluginInitializerContext) {
    this.logger = initializerContext.logger.get();
  }

  public setup(
    core: CoreSetup,
    { embeddable, usageCollection, visualizations }: VisTypeVegaPluginSetupDependencies
  ) {
    embeddable.registerEmbeddableServerDefinition(VEGA_EMBEDDABLE_TYPE, {
      title: 'Vega',
      getTransforms: (drilldownTransforms) => getTransforms(drilldownTransforms, this.logger),
      getSchema: (getDrilldownsSchema) => getVegaEmbeddableSchema(getDrilldownsSchema),
      // Registered whether or not vega.legacyPanelReplacement is on, so a legacy-referencing Vega
      // panel still held in the browser after the flag is turned off is stored as `legacy_vis`.
      getPanelToSave: getLegacyReferencePanelToSave,
    });

    core.savedObjects.registerType(vegaLibraryItemSavedObjectType);

    if (usageCollection) {
      this.apiUsageCounter = usageCollection.createUsageCounter('vega_api');
    }
    registerRoutes(core.http, this.apiUsageCounter, this.logger);

    const logger = this.logger.get('legacyPanelReplacement');
    visualizations.registerLegacyPanelReplacement(VEGA_VIS_NAME, {
      to: VEGA_EMBEDDABLE_TYPE,
      replace: (args) => {
        if (!this.legacyVegaPanelReplacementEnabled) return;
        const result = getLegacyVegaReplacementPanel({ ...args, logger });
        if ('unsupportedReason' in result) {
          logger.warn(
            `Legacy Vega panel was not replaced with a vega panel, because ${result.unsupportedReason}`
          );
          return;
        }
        return result.config satisfies VegaByValueState;
      },
    });

    return {};
  }

  public start(core: CoreStart) {
    this.legacyVegaPanelReplacementSubscription = core.featureFlags
      .getBooleanValue$(
        LEGACY_VEGA_PANEL_REPLACEMENT_FEATURE_FLAG,
        LEGACY_VEGA_PANEL_REPLACEMENT_DEFAULT
      )
      .pipe(distinctUntilChanged())
      .subscribe((enabled) => {
        this.legacyVegaPanelReplacementEnabled = enabled;
      });
    return {};
  }

  public stop() {
    this.legacyVegaPanelReplacementSubscription?.unsubscribe();
  }
}
