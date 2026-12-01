/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, CoreStart, Plugin } from '@kbn/core/public';
import type { PluginInitializerContext } from '@kbn/core/public';
import type { UiActionsSetup, UiActionsStart } from '@kbn/ui-actions-plugin/public';
import { createStartServicesGetter } from '@kbn/kibana-utils-plugin/public';
import type { DiscoverSetup, DiscoverStart } from '@kbn/discover-plugin/public';
import type { SharePluginSetup, SharePluginStart } from '@kbn/share-plugin/public';
import type { EmbeddableSetup, EmbeddableStart } from '@kbn/embeddable-plugin/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { FieldFormatsStart } from '@kbn/field-formats-plugin/public';
import type { FileUploadPluginStart } from '@kbn/file-upload-plugin/public';
import type { KqlPluginStart } from '@kbn/kql/public';
import { registerIndexEditorActions, registerIndexEditorAnalyticsEvents } from '@kbn/index-editor';
import { ON_APPLY_FILTER, ON_OPEN_PANEL_MENU } from '@kbn/ui-actions-plugin/common/trigger_ids';
import type { Config } from '../common';

export interface DiscoverEnhancedSetupDependencies {
  discover: DiscoverSetup;
  embeddable: EmbeddableSetup;
  share?: SharePluginSetup;
  uiActions: UiActionsSetup;
}

export interface DiscoverEnhancedStartDependencies {
  data: DataPublicPluginStart;
  discover: DiscoverStart;
  embeddable: EmbeddableStart;
  fieldFormats: FieldFormatsStart;
  fileUpload: FileUploadPluginStart;
  kql: KqlPluginStart;
  share?: SharePluginStart;
  uiActions: UiActionsStart;
}

export class DiscoverEnhancedPlugin implements Plugin<
  void,
  void,
  DiscoverEnhancedSetupDependencies,
  DiscoverEnhancedStartDependencies
> {
  public readonly config: Config;

  constructor(protected readonly context: PluginInitializerContext) {
    this.config = context.config.get<Config>();
  }

  setup(
    core: CoreSetup<DiscoverEnhancedStartDependencies>,
    { uiActions, share }: DiscoverEnhancedSetupDependencies
  ) {
    const start = createStartServicesGetter(core.getStartServices);
    const isSharePluginInstalled = !!share;

    registerIndexEditorAnalyticsEvents(core.analytics);

    if (isSharePluginInstalled) {
      const params = { start };

      if (this.config.actions.exploreDataInContextMenu.enabled) {
        uiActions.addTriggerActionAsync(ON_OPEN_PANEL_MENU, 'ACTION_EXPLORE_DATA', async () => {
          const { ExploreDataContextMenuAction } = await import('./actions');
          const exploreDataAction = new ExploreDataContextMenuAction(params);
          return exploreDataAction;
        });
      }

      if (this.config.actions.exploreDataInChart.enabled) {
        uiActions.addTriggerActionAsync(ON_APPLY_FILTER, 'ACTION_EXPLORE_DATA_CHART', async () => {
          const { ExploreDataChartAction } = await import('./actions');
          const exploreDataChartAction = new ExploreDataChartAction(params);
          return exploreDataChartAction;
        });
      }
    }
  }

  start(
    core: CoreStart,
    { data, fieldFormats, fileUpload, kql, share, uiActions }: DiscoverEnhancedStartDependencies
  ) {
    // The lookup index editor is registered from X-Pack because it relies on the X-Pack file upload plugin
    if (share) {
      registerIndexEditorActions({
        coreStart: core,
        data,
        fieldFormats,
        fileUpload,
        kql,
        share,
        uiActions,
      });
    }
  }

  stop() {}
}
