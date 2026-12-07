/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type {
  AppMountParameters,
  AppUpdater,
  CoreSetup,
  CoreStart,
  Plugin,
  PluginInitializerContext,
} from '@kbn/core/public';
import type { Logger } from '@kbn/logging';
import { DEFAULT_APP_CATEGORIES } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';

import type { NavigationPublicPluginStart } from '@kbn/navigation-plugin/public';
import { ELASTIC_HTTP_VERSION_HEADER } from '@kbn/core-http-common';

import type {
  CustomIntegrationsSetup,
  CustomIntegrationsStart,
} from '@kbn/custom-integrations-plugin/public';

import type { SharePluginStart } from '@kbn/share-plugin/public';

import { once } from 'lodash';

import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';
import type { DiscoverStart } from '@kbn/discover-plugin/public';
import type { CloudSetup, CloudStart } from '@kbn/cloud-plugin/public';
import type {
  UsageCollectionSetup,
  UsageCollectionStart,
} from '@kbn/usage-collection-plugin/public';

import type { DataPublicPluginSetup, DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { DataViewsPublicPluginStart } from '@kbn/data-views-plugin/public';
import type { HomePublicPluginSetup } from '@kbn/home-plugin/public';
import { Storage } from '@kbn/kibana-utils-browser';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/public';
import type { GlobalSearchPluginSetup } from '@kbn/global-search-plugin/public';

import type { SendRequestResponse } from '@kbn/es-ui-shared-plugin/public';

import type { UnifiedSearchPublicPluginStart } from '@kbn/unified-search-plugin/public';
import type { KqlPluginStart } from '@kbn/kql/public';

import type { DashboardStart } from '@kbn/dashboard-plugin/public';

import { Subject } from 'rxjs';
import type { Subscription } from 'rxjs';

import type { AutomaticImportPluginStart } from '@kbn/automatic-import-plugin/public';
import type { LogsDataAccessPluginStart } from '@kbn/logs-data-access-plugin/public';
import type { EmbeddableStart } from '@kbn/embeddable-plugin/public';
import type { ReportingStart } from '@kbn/reporting-plugin/public';

import type { FleetAuthz } from '../common';
import {
  appRoutesService,
  INTEGRATIONS_PLUGIN_ID,
  PLUGIN_ID,
  setupRouteService,
  registerAwsOnboardingEvents,
} from '../common';
import {
  calculateAuthz,
  calculateEndpointExceptionsPrivilegesFromCapabilities,
  calculatePackagePrivilegesFromCapabilities,
} from '../common/authz';
import type { ExperimentalFeatures } from '../common/experimental_features';
import { parseExperimentalConfigValue } from '../common/experimental_features';
import type {
  CheckPermissionsResponse,
  FleetConfigType,
  PostFleetSetupResponse,
} from '../common/types';

import { API_VERSIONS } from '../common/constants';
import { ENABLE_PORTABLE_ADD_INTEGRATIONS_FLAG } from '../common/constants/feature_flags';

import { registerIacProvisionerTelemetryEvents } from '../common/telemetry/iac_provisioner_events';

import { CUSTOM_LOGS_INTEGRATION_NAME, INTEGRATIONS_BASE_PATH } from './constants';
import type { RequestError } from './hooks';
import { licenseService, sendGetBulkAssets } from './hooks';
import { setHttpClient } from './hooks/use_request';
import { createExtensionRegistrationCallback } from './services/ui_extensions';
import { ExperimentalFeaturesService } from './services/experimental_features';
import type {
  GetBulkAssetsRequest,
  GetBulkAssetsResponse,
  UIExtensionRegistrationCallback,
  UIExtensionsStorage,
} from './types';
import { LazyCustomLogsAssetsExtension } from './lazy_custom_logs_assets_extension';
import { setCustomIntegrations, setCustomIntegrationsStart } from './services/custom_integrations';
import { getFleetDeepLinks } from './deep_links';
import { createIngestHubStart, registerIngestHubApps } from './ingest_hub/register';
import type { IngestFlow, IngestHubStart } from './ingest_hub/types';
import { createLazyAddIntegrationModal } from './lazy_add_integration_modal';
import type { AddIntegrationModalProps } from './applications/integrations/add_integration_modal/types';

export type { FleetConfigType } from '../common/types';

// We need to provide an object instead of void so that dependent plugins know when Fleet
// is disabled.
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface FleetSetup {}

/**
 * Describes public Fleet plugin contract returned at the `start` stage.
 */
export interface FleetStart {
  /** Authorization for the current user */
  authz: FleetAuthz;
  config: FleetConfigType;
  registerExtension: UIExtensionRegistrationCallback;
  isInitialized: () => Promise<true>;
  hooks: {
    epm: {
      getBulkAssets: (
        body: GetBulkAssetsRequest['body']
      ) => Promise<SendRequestResponse<GetBulkAssetsResponse, RequestError>>;
    };
  };
  /** Ingest Hub: lets other plugins register ingest flows and read its navigation availability. */
  ingestHub: IngestHubStart;
  /** A modal that lets the user pick an integration to add, without leaving the host app. */
  addIntegrationModal: {
    /**
     * Whether the modal is available: the value of its feature flag when called. It is not
     * reactive, so a host that calls it during render won't re-render when the flag changes.
     */
    isEnabled: () => boolean;
    /** The modal. Loaded on first render; renders nothing when `isEnabled()` is false. */
    Component: React.FC<AddIntegrationModalProps>;
  };
}

export interface FleetSetupDeps {
  data: DataPublicPluginSetup;
  home?: HomePublicPluginSetup;
  cloud?: CloudSetup;
  globalSearch?: GlobalSearchPluginSetup;
  customIntegrations: CustomIntegrationsSetup;
  usageCollection?: UsageCollectionSetup;
}

export interface FleetStartDeps {
  licensing: LicensingPluginStart;
  data: DataPublicPluginStart;
  dashboard: DashboardStart;
  dataViews: DataViewsPublicPluginStart;
  unifiedSearch: UnifiedSearchPublicPluginStart;
  kql: KqlPluginStart;
  navigation: NavigationPublicPluginStart;
  customIntegrations: CustomIntegrationsStart;
  share: SharePluginStart;
  automaticImport?: AutomaticImportPluginStart;
  cloud?: CloudStart;
  usageCollection?: UsageCollectionStart;
  embeddable: EmbeddableStart;
  logsDataAccess: LogsDataAccessPluginStart;
  reporting?: ReportingStart;
  spaces?: SpacesPluginStart;
}

export interface FleetStartServices extends CoreStart, Exclude<FleetStartDeps, 'cloud'> {
  storage: Storage;
  share: SharePluginStart;
  dashboard: DashboardStart;
  automaticImport?: AutomaticImportPluginStart;
  cloud?: CloudSetup & CloudStart;
  discover?: DiscoverStart;
  spaces?: SpacesPluginStart;
  authz: FleetAuthz;
}

const buildFleetStartServices = ({
  coreStart,
  startDeps,
  cloudSetup,
  storage,
  authz,
}: {
  coreStart: CoreStart;
  startDeps: FleetStartDeps;
  cloudSetup?: CloudSetup;
  storage: Storage;
  authz: FleetAuthz;
}): FleetStartServices => ({
  ...coreStart,
  ...startDeps,
  storage,
  cloud: cloudSetup && startDeps.cloud ? { ...cloudSetup, ...startDeps.cloud } : undefined,
  authz,
});

export class FleetPlugin implements Plugin<FleetSetup, FleetStart, FleetSetupDeps, FleetStartDeps> {
  private config: FleetConfigType;
  private kibanaVersion: string;
  private extensions: UIExtensionsStorage = {};
  private experimentalFeatures: ExperimentalFeatures;
  private storage = new Storage(localStorage);
  private appUpdater$ = new Subject<AppUpdater>();
  private logger: Logger;
  private ingestFlows: IngestFlow[] = [];
  private cloudSetup?: CloudSetup;
  private isAddIntegrationModalEnabled = false;
  private addIntegrationModalFlagSubscription?: Subscription;

  constructor(private readonly initializerContext: PluginInitializerContext) {
    this.config = this.initializerContext.config.get<FleetConfigType>();
    this.experimentalFeatures = parseExperimentalConfigValue(
      this.config.enableExperimental || [],
      this.config.experimentalFeatures || {}
    );
    this.kibanaVersion = initializerContext.env.packageInfo.version;
    this.logger = initializerContext.logger.get();
  }

  public setup(core: CoreSetup<FleetStartDeps, FleetStart>, deps: FleetSetupDeps) {
    const config = this.config;
    const kibanaVersion = this.kibanaVersion;
    const extensions = this.extensions;

    this.cloudSetup = deps.cloud;

    // registerEventType is on AnalyticsServiceSetup (setup), not AnalyticsServiceStart (start).
    registerAwsOnboardingEvents(core.analytics);

    setCustomIntegrations(deps.customIntegrations);

    // TODO: this is a contract leak and an issue.  We shouldn't be setting a module-level
    // variable from plugin setup.  Refactor to an abstraction, if necessary.
    // Set up http client
    setHttpClient(core.http);

    registerIacProvisionerTelemetryEvents(core.analytics);

    // Register Integrations app
    core.application.register({
      id: INTEGRATIONS_PLUGIN_ID,
      category: DEFAULT_APP_CATEGORIES.management,
      appRoute: '/app/integrations',
      title: i18n.translate('xpack.fleet.integrationsAppTitle', {
        defaultMessage: 'Integrations',
      }),
      order: 9019,
      euiIconType: 'logoElastic',
      mount: async (params: AppMountParameters) => {
        const [coreStart, startDeps, fleetStart] = await core.getStartServices();
        const startServices = buildFleetStartServices({
          coreStart,
          startDeps,
          cloudSetup: this.cloudSetup,
          storage: this.storage,
          authz: fleetStart.authz,
        });
        const { renderApp, teardownIntegrations } = await import(
          /* webpackChunkName: "fleet-integrations-app" */ './applications/integrations'
        );

        const Tracker =
          deps.usageCollection?.components.ApplicationUsageTrackingProvider ?? React.Fragment;
        const unmount = renderApp(
          startServices,
          params,
          config,
          kibanaVersion,
          extensions,
          Tracker
        );

        return () => {
          unmount();
          teardownIntegrations(startServices);
        };
      },
    });

    // Register main Fleet app
    core.application.register({
      id: PLUGIN_ID,
      category: DEFAULT_APP_CATEGORIES.management,
      title: i18n.translate('xpack.fleet.appTitle', { defaultMessage: 'Fleet' }),
      order: 9020,
      euiIconType: 'logoElastic',
      appRoute: '/app/fleet',
      updater$: this.appUpdater$,
      deepLinks: getFleetDeepLinks(this.experimentalFeatures),
      mount: async (params: AppMountParameters) => {
        const [coreStart, startDeps, fleetStart] = await core.getStartServices();
        const startServices = buildFleetStartServices({
          coreStart,
          startDeps,
          cloudSetup: this.cloudSetup,
          storage: this.storage,
          authz: fleetStart.authz,
        });
        const { renderApp, teardownFleet } = await import('./applications/fleet');
        const unmount = renderApp(startServices, params, config, kibanaVersion, extensions);
        return () => {
          unmount();
          teardownFleet(startServices);
        };
      },
    });

    // BWC < 7.11 redirect /app/ingestManager to /app/fleet
    core.application.register({
      id: 'ingestManager',
      category: DEFAULT_APP_CATEGORIES.management,
      visibleIn: [],
      title: i18n.translate('xpack.fleet.oldAppTitle', { defaultMessage: 'Ingest Manager' }),
      async mount(params: AppMountParameters) {
        const [coreStart] = await core.getStartServices();
        coreStart.application.navigateToApp('fleet', {
          path: params.history.location.hash,
        });
        return () => {};
      },
    });

    // Register components for home/add data integration
    if (deps.home) {
      const { home } = deps;
      import('./components/home_integration')
        .then(({ TutorialDirectoryHeaderLink, TutorialModuleNotice }) => {
          home.tutorials.registerDirectoryHeaderLink(PLUGIN_ID, TutorialDirectoryHeaderLink);
          home.tutorials.registerModuleNotice(PLUGIN_ID, TutorialModuleNotice);
        })
        .catch(() => {
          this.logger.error('Failed to load home integration components.');
        });

      deps.home.featureCatalogue.register({
        id: 'fleet',
        title: i18n.translate('xpack.fleet.featureCatalogueTitle', {
          defaultMessage: 'Add Elastic Agent integrations',
        }),
        description: i18n.translate('xpack.fleet.featureCatalogueDescription', {
          defaultMessage: 'Add and manage integrations with Elastic Agent',
        }),
        icon: 'indexManagementApp',
        showOnHomePage: true,
        path: INTEGRATIONS_BASE_PATH,
        category: 'data',
        order: 510,
      });
    }

    registerIngestHubApps({
      core,
      kibanaVersion,
      ingestFlows: this.ingestFlows,
      cloudSetup: deps.cloud,
    });

    if (deps.globalSearch) {
      const { globalSearch } = deps;
      import('./search_provider')
        .then(({ createPackageSearchProvider }) => {
          globalSearch.registerResultProvider(createPackageSearchProvider(core));
        })
        .catch(() => {
          this.logger.error('Failed to load search providers.');
        });
    }

    return {};
  }

  public start(core: CoreStart, deps: FleetStartDeps): FleetStart {
    ExperimentalFeaturesService.init(this.experimentalFeatures);
    const registerExtension = createExtensionRegistrationCallback(this.extensions);
    const getPermissions = once(() =>
      core.http.fetch<CheckPermissionsResponse>(appRoutesService.getCheckPermissionsPath(), {
        headers: {
          [ELASTIC_HTTP_VERSION_HEADER]: API_VERSIONS.public.v1,
        },
        version: API_VERSIONS.public.v1,
      })
    );

    // Set up license service
    licenseService.start(deps.licensing.license$);

    const { capabilities } = core.application;
    const authz = {
      ...calculateAuthz({
        fleet: {
          all: capabilities.fleetv2.all as boolean,
          setup: false,
          agents: {
            read: capabilities.fleetv2.agents_read as boolean,
            all: capabilities.fleetv2.agents_all as boolean,
          },
          agentPolicies: {
            read: capabilities.fleetv2.agent_policies_read as boolean,
            all: capabilities.fleetv2.agent_policies_all as boolean,
          },
          settings: {
            read: capabilities.fleetv2.settings_read as boolean,
            all: capabilities.fleetv2.settings_all as boolean,
          },
          generateReports: {
            all: capabilities.fleetv2.generate_report as boolean,
          },
        },
        integrations: {
          all: capabilities.fleet.all as boolean,
          read: capabilities.fleet.read as boolean,
        },
      }),
      packagePrivileges: calculatePackagePrivilegesFromCapabilities(capabilities),
      endpointExceptionsPrivileges:
        calculateEndpointExceptionsPrivilegesFromCapabilities(capabilities),
    };

    // Update Fleet deeplinks with authz
    this.appUpdater$.next(() => ({
      deepLinks: getFleetDeepLinks(this.experimentalFeatures, authz),
    }));

    registerExtension({
      package: CUSTOM_LOGS_INTEGRATION_NAME,
      view: 'package-detail-assets',
      Component: LazyCustomLogsAssetsExtension,
    });

    // Set the custom integrations language clients
    setCustomIntegrationsStart(deps.customIntegrations);

    // Core has no synchronous flag read in the browser: keep the latest value for `isEnabled()`.
    // The observable emits on subscribe, so the value is set before the contract is returned.
    this.addIntegrationModalFlagSubscription = core.featureFlags
      .getBooleanValue$(ENABLE_PORTABLE_ADD_INTEGRATIONS_FLAG, false)
      .subscribe((isEnabled) => {
        this.isAddIntegrationModalEnabled = isEnabled;
      });

    // Fleet UI embedded in another app (the Add integration modal) gets Fleet's own services, so
    // the host doesn't have to assemble them.
    const AddIntegrationModal = createLazyAddIntegrationModal({
      startServices: buildFleetStartServices({
        coreStart: core,
        startDeps: deps,
        cloudSetup: this.cloudSetup,
        storage: this.storage,
        authz,
      }),
      config: this.config,
      kibanaVersion: this.kibanaVersion,
      extensions: this.extensions,
    });

    //  capabilities.fleetv2 returns fleet privileges and capabilities.fleet returns integrations privileges
    return {
      authz,
      config: this.config,
      ingestHub: createIngestHubStart({
        core,
        deps: { spaces: deps.spaces, cloud: deps.cloud },
        isServerless: this.initializerContext.env.packageInfo.buildFlavor === 'serverless',
        ingestFlows: this.ingestFlows,
      }),
      isInitialized: once(async () => {
        const permissionsResponse = await getPermissions();

        if (permissionsResponse?.success) {
          const { isInitialized } = await core.http.post<PostFleetSetupResponse>(
            setupRouteService.getSetupPath(),
            {
              version: API_VERSIONS.public.v1,
            }
          );
          if (!isInitialized) {
            throw new Error('Unknown setup error');
          }

          return true;
        } else {
          throw new Error(permissionsResponse?.error || 'Unknown permissions error');
        }
      }),

      registerExtension,

      hooks: {
        epm: {
          // hook exported to be used in monitoring-ui
          getBulkAssets: sendGetBulkAssets,
        },
      },

      addIntegrationModal: {
        isEnabled: () => this.isAddIntegrationModalEnabled,
        Component: AddIntegrationModal,
      },
    };
  }

  public stop() {
    // Stopped here, not when an app unmounts: embedded Fleet UI outside the apps still reads it.
    licenseService.stop();
    this.addIntegrationModalFlagSubscription?.unsubscribe();
  }
}
