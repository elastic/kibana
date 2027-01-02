/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { combineLatest, filter, type Observable, Subject, type Subscription } from 'rxjs';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import type {
  AppDeepLinkLocations,
  AppMountParameters,
  AppUpdater,
  CoreSetup,
  CoreStart,
  Plugin,
  PluginInitializerContext,
} from '@kbn/core/public';
import { DEFAULT_APP_CATEGORIES } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { Storage } from '@kbn/kibana-utils-browser';
import type { Logger } from '@kbn/logging';
import type { RecentlyAccessed } from '@kbn/recently-accessed';
import {
  WORKFLOWS_GLOBAL_EXECUTIONS_VIEW_ENABLED_SETTING_ID,
  WORKFLOWS_LIBRARY_ENABLED_SETTING_ID,
  WORKFLOWS_UI_SETTING_ID,
} from '@kbn/workflows/common/constants';
import { getWorkflowsCapabilities } from '@kbn/workflows-ui';
import { AvailabilityService } from './common/lib/availability';
import { TelemetryService } from './common/lib/telemetry/telemetry_service';
import type { WorkflowsBaseTelemetry } from './common/service/telemetry';
import type { DeepLinksParams } from './deep_links';
import { getDeepLinks } from './deep_links';
import {
  getRecentlyViewedWorkflowsNavItems$,
  startRecentlyViewedWorkflows,
} from './features/recently_viewed_workflows/model/recently_viewed_workflows';
import { triggerSchemas } from './trigger_schemas';
import { registerConnectorEventTriggersPublic } from './triggers/register_connector_event_triggers';
import type {
  WorkflowsPublicPluginSetup,
  WorkflowsPublicPluginSetupDependencies,
  WorkflowsPublicPluginStart,
  WorkflowsPublicPluginStartAdditionalServices,
  WorkflowsPublicPluginStartDependencies,
  WorkflowsServices,
} from './types';
import { PLUGIN_ID, PLUGIN_NAME } from '../common';
import { stepSchemas } from '../common/step_schemas';

/** The server config the browser gets (`exposeToBrowser`). */
interface WorkflowsManagementPublicConfig {
  forms: { enabled: boolean };
  runAsModes?: { enabled?: boolean };
  import: { maxPayloadBytes?: number };
}

export class WorkflowsPlugin implements Plugin<
  WorkflowsPublicPluginSetup,
  WorkflowsPublicPluginStart,
  WorkflowsPublicPluginSetupDependencies,
  WorkflowsPublicPluginStartDependencies
> {
  private logger: Logger;
  private appUpdater$: Subject<AppUpdater>;
  private telemetryService: TelemetryService;
  private cachedTelemetry: WorkflowsBaseTelemetry | null = null;
  private availabilityService: AvailabilityService;
  private agentBuilderPromise: Promise<AgentBuilderPluginStart | undefined> | undefined;
  private settingsSubscription?: Subscription;
  private appVisibilitySubscription?: Subscription;
  private recentlyViewedWorkflows?: RecentlyAccessed;
  private readonly formsEnabled: boolean;
  private readonly runAsModesEnabled: boolean;
  private readonly importMaxPayloadBytes: number | undefined;
  private readonly isServerless: boolean;

  constructor(initializerContext: PluginInitializerContext<WorkflowsManagementPublicConfig>) {
    this.logger = initializerContext.logger.get('WorkflowsManagement');
    const config = initializerContext.config.get();
    this.formsEnabled = config.forms.enabled;
    this.runAsModesEnabled = config.runAsModes?.enabled === true;
    this.importMaxPayloadBytes = config.import.maxPayloadBytes;
    this.isServerless = initializerContext.env.packageInfo.buildFlavor === 'serverless';
    this.appUpdater$ = new Subject<AppUpdater>();
    this.telemetryService = new TelemetryService();
    this.availabilityService = new AvailabilityService();
  }

  public setup(
    core: CoreSetup<WorkflowsPublicPluginStartDependencies, WorkflowsPublicPluginStart>,
    plugins: WorkflowsPublicPluginSetupDependencies
  ): WorkflowsPublicPluginSetup {
    // Initialize telemetry service
    this.telemetryService.setup({ analytics: core.analytics });

    // Check if workflows UI is enabled
    const isWorkflowsUiEnabled = core.uiSettings.get<boolean>(WORKFLOWS_UI_SETTING_ID, true);
    /* **************************************************************************************************************************** */
    /* WARNING: DO NOT ADD ANYTHING ABOVE THIS LINE, which can expose workflows UI to users who don't have the feature flag enabled */
    /* **************************************************************************************************************************** */
    // Return early if workflows UI is not enabled, do not register the connector type and UI
    if (!isWorkflowsUiEnabled) {
      return {};
    }

    // Register workflows connector UI component lazily to reduce main bundle size
    const registerConnectorType = async () => {
      const { getWorkflowsConnectorType } = await import('./connectors/workflows');
      plugins.triggersActionsUi.actionTypeRegistry.register(getWorkflowsConnectorType());
    };

    registerConnectorType();

    registerConnectorEventTriggersPublic({
      inboundEventsEnabled: plugins.actions.isInboundEventsEnabled,
      registerTriggerDefinition: (definition) =>
        plugins.workflowsExtensions.registerTriggerDefinition(definition),
    });

    this.setupAgentBuilderStart(core);

    core.application.register({
      id: PLUGIN_ID,
      title: PLUGIN_NAME,
      appRoute: '/app/workflows',
      euiIconType: 'logoElastic',
      visibleIn: this.getVisibleIn({ isAuthorized: true, isAvailable: true }),
      category: DEFAULT_APP_CATEGORIES.management, // Only for the classic navigation
      order: 9015,
      updater$: this.appUpdater$,
      // Deep links are refined reactively in start() from global uiSettings. At bootstrap
      // both the executions view and the template library links are on, matching getDeepLinks defaults.
      deepLinks: getDeepLinks(),
      mount: async (params: AppMountParameters) => {
        // Load application bundle
        const { renderApp } = await import('./application');
        const services = await this.createWorkflowsStartServices(core);

        return renderApp(services, params);
      },
    });

    return {};
  }

  public start(
    core: CoreStart,
    plugins: WorkflowsPublicPluginStartDependencies
  ): WorkflowsPublicPluginStart {
    // Initialize singletons with workflowsExtensions
    stepSchemas.initialize(plugins.workflowsExtensions);
    triggerSchemas.initialize(plugins.workflowsExtensions, { formsEnabled: this.formsEnabled });

    this.subscribeToWorkflowsSettingChange(core);

    // Availability service: set license and subscribe to availability for app visibility changes
    this.availabilityService.setLicense$(plugins.licensing.license$);

    this.subscribeAppVisibilityChanges(core);

    plugins.navigation.registerNavigationLinks({
      id: 'workflowsLinks',
      target: PLUGIN_ID,
      lists: [
        {
          id: 'recent',
          title: i18n.translate('workflows.nav.recentTitle', { defaultMessage: 'Recent' }),
          items$: getRecentlyViewedWorkflowsNavItems$(
            core.http,
            this.getRecentlyViewedWorkflows(core)
          ),
        },
      ],
    });

    return {
      setUnavailableInServerlessTier: (options) => {
        this.availabilityService.setUnavailableInServerlessTier(options.requiredProducts);
      },
      getTelemetry: async () => {
        if (!this.cachedTelemetry) {
          const { WorkflowsBaseTelemetry } = await import('./common/service/telemetry');
          this.cachedTelemetry = new WorkflowsBaseTelemetry(this.telemetryService.getClient());
        }
        return this.cachedTelemetry;
      },
      getQueryClient: async () => {
        const { queryClient } = await import('./shared/lib/query_client');
        return queryClient;
      },
    };
  }

  public stop() {
    this.settingsSubscription?.unsubscribe();
    this.appVisibilitySubscription?.unsubscribe();
    this.availabilityService.stop();
  }

  /**
   * When the user disables workflows via Advanced Settings, bulk-disable all
   * active workflows before the page reloads (requiresPageReload is set).
   */
  private subscribeToWorkflowsSettingChange(core: CoreStart): void {
    this.settingsSubscription = core.settings.client
      .getUpdate$()
      .pipe(
        filter(({ key, oldValue, newValue }) => {
          return key === WORKFLOWS_UI_SETTING_ID && oldValue === true && newValue === false;
        })
      )
      .subscribe(() => {
        core.http
          .post<{ failures: Array<{ id: string; error: string }> }>('/internal/workflows/disable', {
            version: '1',
          })
          .then(({ failures }) => {
            if (failures.length > 0) {
              core.notifications.toasts.addWarning({
                title: i18n.translate('workflows.disableAll.partialFailureTitle', {
                  defaultMessage: 'Some workflows could not be disabled',
                }),
                text: i18n.translate('workflows.disableAll.partialFailureDescription', {
                  defaultMessage:
                    '{count, plural, one {# workflow could} other {# workflows could}} not be disabled and may still run.',
                  values: { count: failures.length },
                }),
              });
            }
          })
          .catch((err) => {
            this.logger.error('Failed to disable all workflows on opt-out', { error: err });
            core.notifications.toasts.addDanger({
              title: i18n.translate('workflows.disableAll.failureTitle', {
                defaultMessage: 'Could not disable workflows',
              }),
              text: i18n.translate('workflows.disableAll.failureDescription', {
                defaultMessage: 'Workflows may still run. Try again.',
              }),
            });
          });
      });
  }

  /**
   * Subscribes to the availability change and updates the application visibility accordingly.
   * @param core - The core start services.
   */
  private subscribeAppVisibilityChanges(core: CoreStart): void {
    const capabilities = getWorkflowsCapabilities(core.application.capabilities);
    const isAuthorized = capabilities.canReadWorkflow; // Read privilege is the minimum privilege required

    const isAvailable$ = this.availabilityService.getIsAvailable$();

    const deepLinksFlags$: Observable<DeepLinksParams> = combineLatest({
      libraryEnabled: core.settings.globalClient.get$<boolean>(
        WORKFLOWS_LIBRARY_ENABLED_SETTING_ID,
        true
      ),
      executionsViewEnabled: core.settings.globalClient.get$<boolean>(
        WORKFLOWS_GLOBAL_EXECUTIONS_VIEW_ENABLED_SETTING_ID,
        true
      ),
    });

    this.appVisibilitySubscription = combineLatest([isAvailable$, deepLinksFlags$]).subscribe(
      ([isAvailable, deepLinksFlags]) => {
        // Always set the next value of the app updater in a single place to avoid race conditions
        this.appUpdater$.next(() => ({
          visibleIn: this.getVisibleIn({ isAuthorized, isAvailable }),
          deepLinks: getDeepLinks(deepLinksFlags),
        }));
      }
    );
  }

  /**
   * Returns the visible locations for the workflows application based on the user's capabilities and availability.
   * @param isAuthorized - Whether the user is authorized to access workflows UI.
   * @param isAvailable - Whether the workflows application is available (license / tier).
   * @returns The visible locations for the workflows application.
   */
  private getVisibleIn(params: {
    isAuthorized: boolean;
    isAvailable: boolean;
  }): AppDeepLinkLocations[] {
    // Not available takes precedence over authorized.
    if (!params.isAvailable) {
      // Remove generic locations, but keep in 'classicSideNav', 'projectSideNav' and globalSearch to make users aware of the feature.
      return ['globalSearch', 'classicSideNav', 'projectSideNav'];
    }
    if (!params.isAuthorized) {
      // Remove from 'classicSideNav', 'projectSideNav' so it does not use nav real estate, but keep in globalSearch to make it discoverable
      return ['globalSearch'];
    }
    return ['globalSearch', 'home', 'kibanaOverview', 'classicSideNav', 'projectSideNav'];
  }

  /**
   * Wires the agentBuilder start contract through `agentBuilderPromise` so the
   * workflow YAML editor's `use_agent_builder_integration` hook can consume it via
   * Kibana services. Renderer registration is handled by the agentBuilderWorkflows
   * plugin.
   */
  private setupAgentBuilderStart(
    core: CoreSetup<WorkflowsPublicPluginStartDependencies, WorkflowsPublicPluginStart>
  ): void {
    // `core.plugins.onStart` throws synchronously when the named plugin is not in the
    // current build's dependency map — which happens when `agentBuilder` is disabled
    // for the running solution/tier (e.g. serverless security essentials sets
    // `xpack.agentBuilder.enabled: false`). The synchronous throw bypasses the
    // promise `.catch`, so we wrap the call in try/catch and fall back to undefined.
    try {
      this.agentBuilderPromise = core.plugins
        .onStart<{ agentBuilder: AgentBuilderPluginStart }>('agentBuilder')
        .then(({ agentBuilder }) => (agentBuilder.found ? agentBuilder.contract : undefined))
        .catch(() => undefined);
    } catch {
      this.agentBuilderPromise = Promise.resolve(undefined);
    }
  }

  /** The side navigation and the app must share one history to see each other's updates. */
  private getRecentlyViewedWorkflows(core: CoreStart): RecentlyAccessed {
    this.recentlyViewedWorkflows ??= startRecentlyViewedWorkflows(core);
    return this.recentlyViewedWorkflows;
  }

  /** Creates the start services to be used in the Kibana services context of the workflows application */
  private async createWorkflowsStartServices(
    core: CoreSetup<WorkflowsPublicPluginStartDependencies, WorkflowsPublicPluginStart>
  ): Promise<WorkflowsServices> {
    // Get start services as specified in kibana.jsonc
    const [coreStart, depsStart] = await core.getStartServices();

    const agentBuilder = await this.agentBuilderPromise;

    const additionalServices: WorkflowsPublicPluginStartAdditionalServices = {
      storage: new Storage(localStorage),
      securityUi: depsStart.security.uiApi,
      workflowsManagement: {
        availability: this.availabilityService,
        telemetry: this.telemetryService.getClient(),
        agentBuilder,
        recentlyViewed: this.getRecentlyViewedWorkflows(coreStart),
        runAsModesEnabled: this.runAsModesEnabled,
        importMaxPayloadBytes: this.importMaxPayloadBytes,
        isServerless: this.isServerless,
      },
    };

    // Make sure the workflows extensions registries are ready before using the services
    await depsStart.workflowsExtensions.isReady();

    return {
      ...coreStart,
      ...depsStart,
      security: coreStart.security,
      ...additionalServices,
    };
  }
}
