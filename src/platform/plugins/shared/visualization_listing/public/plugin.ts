/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import type { Plugin, CoreSetup, CoreStart } from '@kbn/core/public';
import type { SavedObjectTaggingOssPluginStart } from '@kbn/saved-objects-tagging-oss-plugin/public';
import type { VisualizationsStart } from '@kbn/visualizations-plugin/public';
import type { DashboardSetup, DashboardListingTab } from '@kbn/dashboard-plugin/public';
import type { EmbeddableStart } from '@kbn/embeddable-plugin/public';
import { i18n } from '@kbn/i18n';

export interface VisualizationListingStartDependencies {
  visualizations: VisualizationsStart;
  embeddable: EmbeddableStart;
  savedObjectsTaggingOss?: SavedObjectTaggingOssPluginStart;
}

interface SetupDependencies {
  dashboard?: DashboardSetup;
}

/** @public */
export type VisualizationListingPluginStart = void;
export type VisualizationListingPluginSetup = void;

/** @public */
export class VisualizationListingPlugin implements Plugin<
  VisualizationListingPluginSetup,
  VisualizationListingPluginStart,
  SetupDependencies,
  VisualizationListingStartDependencies
> {
  public setup(
    core: CoreSetup<VisualizationListingStartDependencies>,
    dependencies: SetupDependencies
  ) {
    const tabTitle = i18n.translate('visualizationListing.listingViewTitle', {
      defaultMessage: 'Visualizations',
    });
    const visualizationsTabConfig: DashboardListingTab = {
      title: tabTitle,
      id: 'visualizations',
      pageDataTestSubject: 'visualizationLandingPage',
      load: async ({ getBreadcrumbs }) => {
        const [[coreStart, pluginsStart], { VisualizationContentList }] = await Promise.all([
          core.getStartServices(),
          import('./components/visualization_content_list'),
        ]);

        return React.createElement(VisualizationContentList, {
          core: coreStart,
          visualizations: pluginsStart.visualizations,
          embeddable: pluginsStart.embeddable,
          savedObjectsTagging: pluginsStart.savedObjectsTaggingOss?.getTaggingApi(),
          getBreadcrumbs,
        });
      },
      deepLink: {
        title: i18n.translate('visualizationListing.deepLinkTitle', {
          defaultMessage: 'Visualize library',
        }),
        visibleIn: ['globalSearch'],
      },
      createAction: {
        order: 1,
        label: i18n.translate('visualizationListing.createVisualizationButtonLabel', {
          defaultMessage: 'Create visualization',
        }),
        iconType: 'chartBarVertical',
        create: async (path: string) => {
          const [coreStart, pluginsStart] = await core.getStartServices();
          const { showNewVisModalFromDashboard } = await import('./show_new_vis_modal');
          const { application } = coreStart;
          const stateTransfer = pluginsStart.embeddable.getStateTransfer();
          await showNewVisModalFromDashboard(coreStart, pluginsStart.visualizations, (appId) => [
            {
              text: stateTransfer.getAppNameFromId(appId) ?? appId,
              href: application.getUrlForApp(appId),
            },
            {
              text: tabTitle,
              href: application.getUrlForApp(appId, { path }),
            },
          ]);
        },
      },
    };

    if (dependencies.dashboard) {
      dependencies.dashboard.registerListingPageTab(visualizationsTabConfig);
    }
  }

  public start(_core: CoreStart, _plugins: VisualizationListingStartDependencies): void {
    // nothing to do here
  }
}
