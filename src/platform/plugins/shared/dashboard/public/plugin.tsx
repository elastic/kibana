/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject, filter, map, combineLatest, type Subscription } from 'rxjs';

import type {
  ContentManagementPublicSetup,
  ContentManagementPublicStart,
} from '@kbn/content-management-plugin/public';
import type {
  App,
  AppDeepLink,
  AppMountParameters,
  AppUpdater,
  Plugin,
  PluginInitializerContext,
  ScopedHistory,
} from '@kbn/core/public';
import {
  APP_WRAPPER_CLASS,
  DEFAULT_APP_CATEGORIES,
  type CoreSetup,
  type CoreStart,
} from '@kbn/core/public';
import type { DataPublicPluginSetup, DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { LensPublicSetup, LensPublicStart } from '@kbn/lens-plugin/public';
import type { DataViewEditorStart } from '@kbn/data-view-editor-plugin/public';
import type { EmbeddableSetup, EmbeddableStart } from '@kbn/embeddable-plugin/public';
import type { FieldFormatsStart } from '@kbn/field-formats-plugin/public/plugin';
import type { HomePublicPluginSetup } from '@kbn/home-plugin/public';
import { i18n } from '@kbn/i18n';
import type { Start as InspectorStartContract } from '@kbn/inspector-plugin/public';
import { replaceUrlHashQuery } from '@kbn/kibana-utils-common';
import { createKbnUrlTracker } from '@kbn/kibana-utils-browser';
import type { NavigationPublicPluginStart } from '@kbn/navigation-plugin/public';
import type { NoDataPagePluginStart } from '@kbn/no-data-page-plugin/public';
import type {
  ObservabilityAIAssistantPublicSetup,
  ObservabilityAIAssistantPublicStart,
} from '@kbn/observability-ai-assistant-plugin/public';
import type { SavedObjectsManagementPluginStart } from '@kbn/saved-objects-management-plugin/public';
import type { SavedObjectTaggingOssPluginStart } from '@kbn/saved-objects-tagging-oss-plugin/public';
import type {
  ScreenshotModePluginSetup,
  ScreenshotModePluginStart,
} from '@kbn/screenshot-mode-plugin/public';
import type { SearchSessionsManagementPluginStart } from '@kbn/search-sessions-management-plugin/public';
import type { ServerlessPluginStart } from '@kbn/serverless/public';
import type {
  ExportShareDerivatives,
  SharePluginSetup,
  SharePluginStart,
} from '@kbn/share-plugin/public';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';
import { type UiActionsSetup, type UiActionsStart } from '@kbn/ui-actions-plugin/public';
import type { UnifiedSearchPublicPluginStart } from '@kbn/unified-search-plugin/public';
import type { UrlForwardingSetup, UrlForwardingStart } from '@kbn/url-forwarding-plugin/public';
import type {
  UsageCollectionSetup,
  UsageCollectionStart,
} from '@kbn/usage-collection-plugin/public';
import type { CPSPluginStart } from '@kbn/cps/public';
import type { PublishingSubject } from '@kbn/presentation-publishing';
import type { DashboardState } from '@kbn/as-code-dashboard-schema';
import { DashboardAppLocatorDefinition } from '../common/locator/locator';
import { EXPORT_REFERENCED_OBJECTS_ENABLED_FLAG } from '../common/constants';
import type { DashboardMountContextProps } from './dashboard_app/types';
import type { DashboardListingTab } from './dashboard_listing/types';
import {
  DASHBOARD_APP_ID,
  DASHBOARD_DRILLDOWN_TYPE,
  LANDING_PAGE_PATH,
  SEARCH_SESSION_ID,
} from '../common/page_bundle_constants';
import { untilPluginStartServicesReady, setKibanaServices } from './services/kibana_services';
import { dashboardAppClientApi$ } from './services/dashboard_app_client_api';
import { getDashboardRecentlyAccessedService } from './services/dashboard_recently_accessed_service';
import { setLogger } from './services/logger';
import { registerActions } from './dashboard_actions/register_actions';
import { getDashboardPageTitle } from './dashboard_app/_dashboard_app_strings';
import { setupUrlForwarding } from './dashboard_app/url/setup_url_forwarding';
import type { FindDashboardsService } from './dashboard_client';
import { DASHBOARD_DURATION_START_MARK } from './dashboard_api/telemetry/dashboard_duration_start_mark';
import { dashboardSavedEventSchema } from './dashboard_api/telemetry/report_dashboard_saved';
import {
  DASHBOARD_PANEL_SELECTION_STARTED_EVENT,
  DASHBOARD_SAVED_EVENT,
} from './utils/telemetry_constants';
import type { DashboardApi } from './dashboard_api/types';

export interface DashboardSetupDependencies {
  data: DataPublicPluginSetup;
  embeddable: EmbeddableSetup;
  home?: HomePublicPluginSetup;
  contentManagement: ContentManagementPublicSetup;
  screenshotMode: ScreenshotModePluginSetup;
  share?: SharePluginSetup;
  usageCollection?: UsageCollectionSetup;
  uiActions: UiActionsSetup;
  urlForwarding: UrlForwardingSetup;
  unifiedSearch: UnifiedSearchPublicPluginStart;
  observabilityAIAssistant?: ObservabilityAIAssistantPublicSetup;
  lens?: LensPublicSetup;
}

export interface DashboardStartDependencies {
  data: DataPublicPluginStart;
  dataViewEditor: DataViewEditorStart;
  embeddable: EmbeddableStart;
  fieldFormats: FieldFormatsStart;
  inspector: InspectorStartContract;
  navigation: NavigationPublicPluginStart;
  contentManagement: ContentManagementPublicStart;
  savedObjectsManagement: SavedObjectsManagementPluginStart;
  savedObjectsTaggingOss?: SavedObjectTaggingOssPluginStart;
  screenshotMode: ScreenshotModePluginStart;
  share?: SharePluginStart;
  searchSessionsManagement?: SearchSessionsManagementPluginStart;
  spaces?: SpacesPluginStart;
  uiActions: UiActionsStart;
  unifiedSearch: UnifiedSearchPublicPluginStart;
  urlForwarding: UrlForwardingStart;
  usageCollection?: UsageCollectionStart;
  serverless?: ServerlessPluginStart;
  noDataPage?: NoDataPagePluginStart;
  lens?: LensPublicStart;
  observabilityAIAssistant?: ObservabilityAIAssistantPublicStart;
  cps?: CPSPluginStart;
}

export interface DashboardSetup {
  registerListingPageTab: (tab: DashboardListingTab) => void;
}

/**
 * The start contract for the Dashboard plugin.
 * Provides services for interacting with dashboards from other plugins.
 */
export interface DashboardStart {
  /**
   * Returns the service for finding dashboards.
   *
   * @returns A promise that resolves to the {@link FindDashboardsService}.
   */
  findDashboardsService: () => Promise<FindDashboardsService>;

  /**
   * The API of the loaded dashboard rendered with `publishAsAppClientApi`, if any.
   */
  dashboardAppClientApi$: PublishingSubject<DashboardApi | undefined>;

  /**
   * Checks whether two dashboard states are equal.
   * Panel and pinned panel configs are compared with the comparators provided by their embeddable definitions.
   */
  areEqual: (a: DashboardState, b: DashboardState) => Promise<boolean>;
}

export class DashboardPlugin implements Plugin<
  DashboardSetup,
  DashboardStart,
  DashboardSetupDependencies,
  DashboardStartDependencies
> {
  constructor(initializerContext: PluginInitializerContext) {
    setLogger(initializerContext.logger.get('dashboard'));
  }

  private appStateSubscription?: Subscription;
  private exportReferencedObjectsSubscription?: Subscription;
  private isExportReferencedObjectsEnabled = false;
  private appStateUpdater = new BehaviorSubject<AppUpdater>(() => ({}));
  private urlUpdater = new BehaviorSubject<AppUpdater>(() => ({}));
  private deepLinksUpdater = new BehaviorSubject<AppUpdater>(() => ({}));
  private stopUrlTracking: (() => void) | undefined = undefined;
  private currentHistory: ScopedHistory | undefined = undefined;
  private listingViewRegistry: Set<DashboardListingTab> = new Set();

  public setup(
    core: CoreSetup<DashboardStartDependencies, DashboardStart>,
    { embeddable, share, home, data, urlForwarding }: DashboardSetupDependencies
  ): DashboardSetup {
    core.analytics.registerEventType({
      eventType: 'dashboard_loaded_with_data',
      schema: {},
    });
    core.analytics.registerEventType({
      eventType: DASHBOARD_SAVED_EVENT,
      schema: dashboardSavedEventSchema,
    });
    core.analytics.registerEventType({
      eventType: DASHBOARD_PANEL_SELECTION_STARTED_EVENT,
      schema: {},
    });

    // Lazy-load via @kbn/change-history-ui/telemetry to avoid pulling React UI into page-load bundle.
    void import('@kbn/change-history-ui/telemetry')
      .then(({ registerChangeHistoryTelemetryEvents }) => {
        registerChangeHistoryTelemetryEvents(core.analytics);
      })
      .catch(() => {
        // Telemetry registration must not break plugin setup.
      });

    if (share) {
      share.url.locators.create(
        new DashboardAppLocatorDefinition({
          useHashedUrl: core.uiSettings.get('state:storeInSessionStorage'),
          getDashboardFilterFields: async (dashboardId: string) => {
            const [{ dashboardClient }, { toStoredFilters }] = await Promise.all([
              import('./dashboard_client'),
              import('@kbn/as-code-filters-transforms'),
              untilPluginStartServicesReady(),
            ]);

            const result = await dashboardClient.get(dashboardId);
            return toStoredFilters(result.data.filters) ?? [];
          },
        })
      );
      share.registerShareIntegration<ExportShareDerivatives>('dashboard', {
        id: 'exportJson',
        groupId: 'exportDerivatives',
        getShareIntegrationConfig: async () => {
          const { exportJsonConfig } = await import('./dashboard_renderer/dashboard_module');
          return exportJsonConfig;
        },
      });
      share.registerShareIntegration<ExportShareDerivatives>('dashboard', {
        id: 'exportReferencedObjects',
        groupId: 'exportDerivatives',
        prerequisiteCheck: () => this.isExportReferencedObjectsEnabled,
        getShareIntegrationConfig: async () => {
          const { exportReferencedObjectsConfig } = await import(
            './dashboard_renderer/dashboard_module'
          );
          return exportReferencedObjectsConfig;
        },
      });
    }

    const {
      appMounted,
      appUnMounted,
      stop: stopUrlTracker,
      restorePreviousUrl,
    } = createKbnUrlTracker({
      baseUrl: core.http.basePath.prepend('/app/dashboards'),
      defaultSubUrl: `#${LANDING_PAGE_PATH}`,
      storageKey: `lastUrl:${core.http.basePath.get()}:dashboard`,
      navLinkUpdater$: this.urlUpdater,
      toastNotifications: core.notifications.toasts,
      stateParams: [
        {
          kbnUrlKey: '_g',
          stateUpdate$: data.query.state$.pipe(
            filter(
              ({ changes }) => !!(changes.globalFilters || changes.time || changes.refreshInterval)
            ),
            map(async ({ state }) => {
              const { isFilterPinned } = await import('@kbn/es-query');
              return {
                ...state,
                filters: state.filters?.filter(isFilterPinned),
              };
            })
          ),
        },
      ],
      getHistory: () => this.currentHistory!,
      onBeforeNavLinkSaved: (newNavLink: string) => {
        // Do not save SEARCH_SESSION_ID into nav link, because of possible edge cases
        // that could lead to session restoration failure.
        // see: https://github.com/elastic/kibana/issues/87149

        // We also don't want to store the table list view state.
        // The question is: what _do_ we want to save here? :)
        const tableListUrlState = ['s', 'title', 'sort', 'sortdir', 'created_by', 'favorites'];
        return replaceUrlHashQuery(newNavLink, (query) => {
          [SEARCH_SESSION_ID, ...tableListUrlState].forEach((param) => {
            delete query[param];
          });
          return query;
        });
      },
    });

    this.stopUrlTracking = () => {
      stopUrlTracker();
    };

    this.appStateSubscription = combineLatest([this.urlUpdater, this.deepLinksUpdater]).subscribe(
      ([urlUpdater, deepLinksUpdater]) => {
        this.appStateUpdater.next((app) => ({
          ...urlUpdater(app),
          ...deepLinksUpdater(app),
        }));
      }
    );

    const app: App = {
      id: DASHBOARD_APP_ID,
      title: getDashboardPageTitle(),
      order: 2500,
      euiIconType: 'logoKibana',
      defaultPath: `#${LANDING_PAGE_PATH}`,
      updater$: this.appStateUpdater,
      category: DEFAULT_APP_CATEGORIES.kibana,
      mount: async (params: AppMountParameters) => {
        performance.mark(DASHBOARD_DURATION_START_MARK);
        this.currentHistory = params.history;
        params.element.classList.add(APP_WRAPPER_CLASS);
        const [{ mountApp }, { initializeDashboardApiServices }] = await Promise.all([
          import('./dashboard_app/dashboard_router'),
          import('./dashboard_renderer/dashboard_module'),
          untilPluginStartServicesReady(),
        ]);
        appMounted();

        const [[coreStart], _] = await Promise.all([
          core.getStartServices(),
          initializeDashboardApiServices(),
        ]);

        const mountContext: DashboardMountContextProps = {
          restorePreviousUrl,
          scopedHistory: () => this.currentHistory!,
          onAppLeave: params.onAppLeave,
          setHeaderActionMenu: params.setHeaderActionMenu,
          getListingTabs: () => Array.from(this.listingViewRegistry as Set<DashboardListingTab>),
        };

        return mountApp({
          coreStart,
          appUnMounted,
          element: params.element,
          mountContext,
        });
      },
    };

    core.application.register(app);

    setupUrlForwarding(urlForwarding);

    const dashboardAppTitle = i18n.translate('dashboard.featureCatalogue.dashboardTitle', {
      defaultMessage: 'Dashboard',
    });

    if (home) {
      home.featureCatalogue.register({
        id: DASHBOARD_APP_ID,
        title: dashboardAppTitle,
        subtitle: i18n.translate('dashboard.featureCatalogue.dashboardSubtitle', {
          defaultMessage: 'Analyze data in dashboards.',
        }),
        description: i18n.translate('dashboard.featureCatalogue.dashboardDescription', {
          defaultMessage: 'Display and share a collection of visualizations and search results.',
        }),
        icon: 'dashboardApp',
        path: `/app/${DASHBOARD_APP_ID}#${LANDING_PAGE_PATH}`,
        showOnHomePage: false,
        category: 'data',
        solutionId: 'kibana',
        order: 100,
      });
    }

    embeddable.registerDrilldown(DASHBOARD_DRILLDOWN_TYPE, async () => {
      const { dashboardDrilldown } = await import('./dashboard_renderer/dashboard_module');
      return dashboardDrilldown;
    });

    return {
      registerListingPageTab: (tab: DashboardListingTab) => {
        this.listingViewRegistry.add(tab);
      },
    };
  }

  public start(core: CoreStart, plugins: DashboardStartDependencies): DashboardStart {
    setKibanaServices(core, plugins);

    this.exportReferencedObjectsSubscription = core.featureFlags
      .getBooleanValue$(EXPORT_REFERENCED_OBJECTS_ENABLED_FLAG, false)
      .subscribe((enabled) => {
        this.isExportReferencedObjectsEnabled = enabled;
      });

    registerActions(plugins);

    plugins.navigation.registerNavigationLinks({
      id: 'dashboardLinks',
      target: 'dashboards',
      lists: [
        {
          id: 'recentlyViewed',
          title: i18n.translate('dashboard.navigation.recentlyViewedTitle', {
            defaultMessage: 'Recently viewed',
          }),
          items$: getDashboardRecentlyAccessedService()
            .get$()
            .pipe(
              map((items) =>
                items.map((item) => ({
                  id: item.id,
                  href: core.http.basePath.prepend(item.link),
                  label: item.label,
                }))
              )
            ),
        },
      ],
    });

    plugins.uiActions.registerActionAsync('searchDashboardAction', async () => {
      const { searchAction } = await import('./dashboard_client');
      return searchAction;
    });

    plugins.uiActions.registerActionAsync('getDashboardsByIdsAction', async () => {
      const { getDashboardsByIdsAction } = await import('./dashboard_client');
      return getDashboardsByIdsAction;
    });

    const deepLinks: AppDeepLink[] = [];
    for (const tab of this.listingViewRegistry as Set<DashboardListingTab>) {
      if (tab.deepLink) {
        deepLinks.push({
          id: tab.id,
          title: tab.deepLink.title,
          path: `#${LANDING_PAGE_PATH}/${tab.id}`,
          visibleIn: tab.deepLink.visibleIn,
        });
      }
    }

    if (deepLinks.length > 0) {
      this.deepLinksUpdater.next(() => ({ deepLinks }));
    }

    return {
      findDashboardsService: async () => {
        const { findService } = await import('./dashboard_client');
        return findService;
      },
      dashboardAppClientApi$,
      areEqual: async (a: DashboardState, b: DashboardState) => {
        const { areEqual } = await import('./dashboard_renderer/dashboard_module');
        return areEqual(a, b, async (type: string, embeddableState: object) => {
          const definition = await plugins.embeddable.getEmbeddableDefinition(type);
          return definition?.getComparators?.(embeddableState);
        });
      },
    };
  }

  public stop() {
    if (this.stopUrlTracking) {
      this.stopUrlTracking();
    }
    this.appStateSubscription?.unsubscribe();
    this.exportReferencedObjectsSubscription?.unsubscribe();
  }
}
