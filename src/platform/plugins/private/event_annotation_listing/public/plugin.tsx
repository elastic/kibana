/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Plugin, CoreSetup, CoreStart } from '@kbn/core/public';
import type { SavedObjectTaggingPluginStart } from '@kbn/saved-objects-tagging-plugin/public';
import type { SavedObjectsManagementPluginStart } from '@kbn/saved-objects-management-plugin/public';
import type { ContentManagementPublicStart } from '@kbn/content-management-plugin/public';
import type { DataViewsPublicPluginStart } from '@kbn/data-views-plugin/public/types';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { VisualizationsSetup } from '@kbn/visualizations-plugin/public';
import type { DashboardListingTab, DashboardSetup } from '@kbn/dashboard-plugin/public';
import type { EventAnnotationPluginStart } from '@kbn/event-annotation-plugin/public';
import type { LensPublicStart } from '@kbn/lens-plugin/public';
import type { KqlPluginStart } from '@kbn/kql/public';
import type { TableListTabParentProps } from '@kbn/content-management-tabbed-table-list-view';
import type { EmbeddableStart } from '@kbn/embeddable-plugin/public';
import { i18n } from '@kbn/i18n';
import {
  ANNOTATION_GROUPS_TAB_TITLE,
  ANNOTATION_LANDING_PAGE_TEST_SUBJECT,
  CREATE_ANNOTATION_GROUP_ERROR_TITLE,
  EVENT_ANNOTATION_APP_NAME,
} from './constants';

export interface EventAnnotationListingStartDependencies {
  savedObjectsManagement: SavedObjectsManagementPluginStart;
  eventAnnotation: EventAnnotationPluginStart;
  data: DataPublicPluginStart;
  savedObjectsTagging: SavedObjectTaggingPluginStart;
  dataViews: DataViewsPublicPluginStart;
  embeddable: EmbeddableStart;
  kql: KqlPluginStart;
  contentManagement: ContentManagementPublicStart;
  lens: LensPublicStart;
}

interface SetupDependencies {
  visualizations: VisualizationsSetup;
  dashboard: DashboardSetup;
}

/** @public */
export type EventAnnotationListingPluginStart = void;
export type EventAnnotationListingPluginSetup = void;

/** @public */
export class EventAnnotationListingPlugin implements Plugin<
  EventAnnotationListingPluginSetup,
  EventAnnotationListingPluginStart,
  SetupDependencies,
  EventAnnotationListingStartDependencies
> {
  public setup(
    core: CoreSetup<EventAnnotationListingStartDependencies>,
    dependencies: SetupDependencies
  ) {
    const loadTabContent = async (legacyProps?: TableListTabParentProps) => {
      const { loadAnnotationsTabContent } = await import('./annotations_tab_content');
      return loadAnnotationsTabContent(core, legacyProps);
    };

    const tab = { id: EVENT_ANNOTATION_APP_NAME, title: ANNOTATION_GROUPS_TAB_TITLE };
    dependencies.visualizations.listingViewRegistry.add({
      ...tab,
      getTableList: loadTabContent,
    });

    const dashboardTab: DashboardListingTab = {
      ...tab,
      pageDataTestSubject: ANNOTATION_LANDING_PAGE_TEST_SUBJECT,
      load: () => loadTabContent(),
      createAction: {
        order: 2,
        label: i18n.translate('eventAnnotationListing.createAnnotationButtonLabel', {
          defaultMessage: 'Create annotation',
        }),
        iconType: 'flag',
        create: async (_path: string) => {
          let coreStart: CoreStart | undefined;
          try {
            const [resolvedCoreStart, pluginsStart] = await core.getStartServices();
            coreStart = resolvedCoreStart;
            const { navigateToLensForAnnotationGroup } =
              await import('./components/use_navigate_to_lens');
            await navigateToLensForAnnotationGroup({
              core: coreStart,
              embeddable: pluginsStart.embeddable,
            });
          } catch (error) {
            coreStart?.notifications.toasts.addError(error, {
              title: CREATE_ANNOTATION_GROUP_ERROR_TITLE,
            });
          }
        },
      },
    };
    dependencies.dashboard.registerListingPageTab(dashboardTab);
  }

  public start(core: CoreStart, plugins: object): void {
    // nothing to do here
  }
}
