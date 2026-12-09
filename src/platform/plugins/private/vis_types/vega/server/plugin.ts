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
import { getLegacyVegaExceededLimitMessage, getLegacyVegaReplacementPanel } from '@kbn/vega-utils';
import { toLegacyReferenceState } from '@kbn/visualizations-plugin/common/utils';
import type { VegaLegacyReferenceState } from '../common/utils';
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
} from '../common/constants';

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
    });

    core.savedObjects.registerType(vegaLibraryItemSavedObjectType);

    if (usageCollection) {
      this.apiUsageCounter = usageCollection.createUsageCounter('vega_api');
    }
    // Logs every legacy panel replacement decision, and the conversion warnings of legacy content.
    const logger = this.logger.get('legacyPanelReplacement');
    registerRoutes(core.http, this.apiUsageCounter, this.logger, logger);

    visualizations.registerLegacyPanelReplacement(VEGA_VIS_NAME, {
      to: VEGA_EMBEDDABLE_TYPE,
      replace: (args) => {
        if (!this.legacyVegaPanelReplacementEnabled) return;
        // The dashboard validates a by-value replacement and drops a panel that fails, so over-limit
        // content stays legacy here, unlike by reference.
        const exceededLimitMessage = getLegacyVegaExceededLimitMessage(args.savedVis);
        if (exceededLimitMessage) {
          logger.warn(
            `Legacy Vega panel was not replaced with a vega panel, because ${exceededLimitMessage}`
          );
          return;
        }
        return getLegacyVegaReplacementPanel({ ...args, logger }) satisfies VegaByValueState;
      },
      replaceByReference: ({ savedObjectId, savedVis, panelConfig }) => {
        const keepLegacyPanel = (reason: string, level: 'debug' | 'warn' = 'warn'): undefined => {
          logger[level](
            `By-reference legacy Vega panel [${savedObjectId}] was not replaced with a vega panel, because ${reason}`
          );
          return undefined;
        };
        if (!this.legacyVegaPanelReplacementEnabled) {
          return keepLegacyPanel(`${LEGACY_VEGA_PANEL_REPLACEMENT_FEATURE_FLAG} is off`, 'debug');
        }

        // The panel loads and converts the content itself, so only the spec and limits are read here.
        let exceededLimitMessage: string | undefined;
        try {
          exceededLimitMessage = getLegacyVegaExceededLimitMessage(savedVis);
        } catch (e) {
          return keepLegacyPanel(e.message);
        }

        const replacedMessage = `By-reference legacy Vega panel [${savedObjectId}] was replaced with a vega panel`;
        if (exceededLimitMessage) {
          logger.warn(`${replacedMessage}, though ${exceededLimitMessage}`);
        } else {
          logger.debug(replacedMessage);
        }
        // Vega ignores the legacy `uiState`, but the panel keeps it so saving stores it again.
        return toLegacyReferenceState(
          savedObjectId,
          panelConfig
        ) satisfies VegaLegacyReferenceState;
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
