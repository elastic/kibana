/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PluginSetup as DataPluginSetup } from '@kbn/data-plugin/server';
import type {
  PluginInitializerContext,
  CoreSetup,
  CoreStart,
  Plugin,
  Logger,
} from '@kbn/core/server';
import type { EmbeddableSetup } from '@kbn/embeddable-plugin/server';
import type { ContentManagementServerSetup } from '@kbn/content-management-plugin/server';
import { VISUALIZE_EMBEDDABLE_TYPE } from '@kbn/visualizations-common';
import { capabilitiesProvider } from './capabilities_provider';
import { VisualizationsStorage } from './content_management';

import type { VisualizationsServerSetup, VisualizationsServerStart } from './types';
import { makeVisualizeEmbeddableFactory } from './embeddable/make_visualize_embeddable_factory';
import { getVisualizationSavedObjectType, registerReadOnlyVisType } from './saved_objects';
import { CONTENT_ID, LATEST_VERSION } from '../common/content_management';
import { getTransforms } from '../common/embeddable/transforms/get_transforms';
import { getLegacyPanelReplacementRegistry } from './legacy_panel_replacements/registry';
import { getLegacyVisReplacementPanel } from './legacy_panel_replacements/get_replacement_panel';
import { registerLegacyPanelReplacementRoute } from './legacy_panel_replacements/register_legacy_panel_replacement_route';

export class VisualizationsPlugin implements Plugin<
  VisualizationsServerSetup,
  VisualizationsServerStart
> {
  private readonly logger: Logger;
  private readonly legacyPanelReplacementRegistry = getLegacyPanelReplacementRegistry();

  constructor(private readonly initializerContext: PluginInitializerContext) {
    this.logger = initializerContext.logger.get();
  }

  public setup(
    core: CoreSetup,
    plugins: {
      embeddable: EmbeddableSetup;
      data: DataPluginSetup;
      contentManagement: ContentManagementServerSetup;
    }
  ) {
    this.logger.debug('visualizations: Setup');

    const getSearchSourceMigrations = plugins.data.search.searchSource.getAllMigrations.bind(
      plugins.data.search.searchSource
    );
    core.savedObjects.registerType(getVisualizationSavedObjectType(getSearchSourceMigrations));
    core.capabilities.registerProvider(capabilitiesProvider);

    plugins.embeddable.registerLegacyPersistableState(
      makeVisualizeEmbeddableFactory(getSearchSourceMigrations)()
    );

    plugins.embeddable.registerEmbeddableServerDefinition(VISUALIZE_EMBEDDABLE_TYPE, {
      title: 'Legacy visualization',
      getTransforms,
      getReplacementPanel: getLegacyVisReplacementPanel(
        this.legacyPanelReplacementRegistry.getLegacyPanelReplacement
      ),
    });

    registerLegacyPanelReplacementRoute(
      core.http,
      this.legacyPanelReplacementRegistry.getLegacyPanelReplacement,
      this.logger.get('legacyPanelReplacement')
    );

    plugins.contentManagement.register({
      id: CONTENT_ID,
      storage: new VisualizationsStorage({
        logger: this.logger,
        throwOnResultValidationError: this.initializerContext.env.mode.dev,
      }),
      version: {
        latest: LATEST_VERSION,
      },
    });

    return {
      registerReadOnlyVisType,
      registerLegacyPanelReplacement:
        this.legacyPanelReplacementRegistry.registerLegacyPanelReplacement,
    };
  }

  public start(core: CoreStart) {
    this.logger.debug('visualizations: Started');
    return {};
  }

  public stop() {}
}
