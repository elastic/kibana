/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CoreSetup,
  CoreStart,
  KibanaRequest,
  Logger,
  Plugin,
  PluginInitializerContext,
} from '@kbn/core/server';
import { DEFAULT_APP_CATEGORIES, SavedObjectsClient } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import { LockManagerService } from '@kbn/lock-manager';
import { AlertsLocatorDefinition, sloFeatureId } from '@kbn/observability-plugin/common';
import { SLO_ALERTING_FEATURES } from '@kbn/rule-data-utils';
import { mapValues } from 'lodash';
import { registerDataProviders } from './agent_builder/register_data_provider';
import { getSloClientWithRequest } from './client';
import { registerSloUsageCollector } from './lib/collectors/register';
import { registerAlertContextProvider } from './lib/nightshift/register_alert_context_provider';
import { registerAlertsEmbeddable } from './lib/embeddables/register_alerts_embeddable';
import { registerBurnRateEmbeddable } from './lib/embeddables/register_burn_rate_embeddable';
import { registerErrorBudgetEmbeddable } from './lib/embeddables/register_error_budget_embeddable';
import { registerOverviewEmbeddable } from './lib/embeddables/register_overview_embeddable';
import { getScopedClusterClientWithInspect } from './lib/inspect/create_inspectable_scoped_cluster_client';
import { registerBurnRateRule } from './lib/rules/register_burn_rate_rule';
import { registerSloEbtEvents, SloTelemetryService, toEventOrigin } from './lib/telemetry';
import { getSloServerRouteRepository } from './routes/utils/get_slo_server_route_repository';
import { registerServerRoutes } from './routes/utils/register_routes';
import type { SLORoutesDependencies } from './routes/utils/types';
import {
  slo,
  sloComposite,
  sloGlobalSettings,
  sloEsqlExecution,
  sloEsqlExecutionEncryption,
  sloSettings,
  SO_SLO_COMPOSITE_TYPE,
  SO_SLO_GLOBAL_SETTINGS_TYPE,
  SO_SLO_SETTINGS_TYPE,
  SO_SLO_TEMPLATE_TYPE,
  SO_SLO_TYPE,
} from './saved_objects';
import {
  DefaultResourceInstaller,
  DefaultSLODefinitionRepository,
  TransformManager,
  ResourceInstallState,
} from './services';
import { DefaultCompositeSLORepository } from './services/composites/composite_slo_repository';
import { DefaultSLOGlobalSettingsRepository } from './services/global_settings';
import { DefaultSLOSettingsRepository } from './services/slo_settings_repository';
import { DefaultSLOTemplateRepository } from './services/slo_template_repository';
import { createEsqlExecutionRepository } from './services/esql_rollup/esql_execution_repository';
import { SummaryTransformGenerator } from './services/summary_transform_generator/summary_transform_generator';
import { BulkDeleteTask } from './services/tasks/bulk_delete/bulk_delete_task';
import { CompositeSloSummaryTask } from './services/tasks/composite_slo_summary_task/composite_slo_summary_task';
import { HealthScanTask } from './services/tasks/health_scan_task/health_scan_task';
import { OrphanSummaryCleanupTask } from './services/tasks/orphan_summary_cleanup_task/orphan_summary_cleanup_task';
import { ResourcesReconcileTask } from './services/tasks/resources_reconcile_task/resources_reconcile_task';
import { SliEmptyIndexCleanupTask } from './services/tasks/sli_empty_index_cleanup_task/sli_empty_index_cleanup_task';
import { SliRetentionTask } from './services/tasks/sli_retention_task/sli_retention_task';
import { EsqlRollupTask } from './services/tasks/esql_rollup_task/esql_rollup_task';
import { StaleInstancesCleanupTask } from './services/tasks/stale_instances_cleanup_task/stale_instances_cleanup_task';
import { TempSummaryCleanupTask } from './services/tasks/temp_summary_cleanup_task/temp_summary_cleanup_task';
import {
  createTransformGenerators,
  RollupTransformGenerator,
} from './services/transform_generators';
import { DEFAULT_RETRY_OPTIONS, REQUEST_RETRY_OPTIONS } from './utils/retry';
import type {
  SLOConfig,
  SLOPluginSetupDependencies,
  SLOPluginStartDependencies,
  SLOServerSetup,
  SLOServerStart,
} from './types';

export class SLOPlugin implements Plugin<
  SLOServerSetup,
  SLOServerStart,
  SLOPluginSetupDependencies,
  SLOPluginStartDependencies
> {
  private readonly logger: Logger;
  private readonly config: SLOConfig;
  private readonly isServerless: boolean;
  private readonly isDev: boolean;
  private isCpsEnabled: boolean = false;
  private orphanSummaryCleanupTask?: OrphanSummaryCleanupTask;
  private tempSummaryCleanupTask?: TempSummaryCleanupTask;
  private staleInstancesCleanupTask?: StaleInstancesCleanupTask;
  private compositeSloSummaryTask?: CompositeSloSummaryTask;
  private resourcesReconcileTask?: ResourcesReconcileTask;
  private sliRetentionTask?: SliRetentionTask;
  private sliEmptyIndexCleanupTask?: SliEmptyIndexCleanupTask;
  private esqlRollupTask?: EsqlRollupTask;

  constructor(private readonly initContext: PluginInitializerContext) {
    this.logger = this.initContext.logger.get();
    this.config = this.initContext.config.get<SLOConfig>();
    this.isServerless = this.initContext.env.packageInfo.buildFlavor === 'serverless';
    this.isDev = this.initContext.env.mode.dev;
  }

  public setup(
    core: CoreSetup<SLOPluginStartDependencies, SLOServerStart>,
    plugins: SLOPluginSetupDependencies
  ): SLOServerSetup {
    this.isCpsEnabled = plugins.cps?.getCpsEnabled() ?? false;
    const lockManager = new LockManagerService(core, this.logger);
    plugins.share.url.locators.create(new AlertsLocatorDefinition());
    const savedObjectTypes = [
      SO_SLO_TYPE,
      SO_SLO_SETTINGS_TYPE,
      SO_SLO_TEMPLATE_TYPE,
      SO_SLO_COMPOSITE_TYPE,
    ];

    const alertingFeatures = SLO_ALERTING_FEATURES;

    plugins.features.registerKibanaFeature({
      id: sloFeatureId,
      name: i18n.translate('xpack.slo.featureRegistry.linkSloTitle', {
        defaultMessage: 'SLOs',
      }),
      order: 1200,
      category: DEFAULT_APP_CATEGORIES.observability,
      app: [sloFeatureId, 'kibana'],
      catalogue: [sloFeatureId, 'observability'],
      alerting: alertingFeatures,
      privileges: {
        all: {
          app: [sloFeatureId, 'kibana'],
          catalogue: [sloFeatureId, 'observability'],
          api: ['slo_write', 'slo_read', 'rac'],
          savedObject: {
            all: [...savedObjectTypes, SO_SLO_GLOBAL_SETTINGS_TYPE],
            read: [],
          },
          alerting: {
            rule: {
              all: alertingFeatures,
              enable: alertingFeatures,
              manual_run: alertingFeatures,
              manage_rule_settings: alertingFeatures,
            },
            alert: {
              all: alertingFeatures,
            },
          },
          ui: ['read', 'write'],
        },
        read: {
          app: [sloFeatureId, 'kibana'],
          catalogue: [sloFeatureId, 'observability'],
          api: ['slo_read', 'rac'],
          savedObject: {
            all: [],
            read: savedObjectTypes,
          },
          alerting: {
            rule: {
              read: alertingFeatures,
            },
            alert: {
              read: alertingFeatures,
            },
          },
          ui: ['read'],
        },
      },
    });

    core.savedObjects.registerType(slo);
    core.savedObjects.registerType(sloSettings);
    core.savedObjects.registerType(sloComposite);
    core.savedObjects.registerType(sloGlobalSettings);
    core.savedObjects.registerType(sloEsqlExecution);
    plugins.encryptedSavedObjects.registerType(sloEsqlExecutionEncryption);

    registerBurnRateRule(plugins.alerting, core.http.basePath, this.isCpsEnabled);
    registerSloUsageCollector(
      plugins.usageCollection,
      this.logger.get('usage-collector'),
      async () => {
        const [coreStart] = await core.getStartServices();
        return new SavedObjectsClient(
          coreStart.savedObjects.createInternalRepository([SO_SLO_COMPOSITE_TYPE])
        );
      }
    );
    registerSloEbtEvents(core.analytics);
    const telemetryService = new SloTelemetryService(core.analytics, this.logger.get('telemetry'));

    const mappedPlugins = mapValues(plugins, (value, key) => {
      return {
        setup: value,
        start: () =>
          core.getStartServices().then(([, pluginStart]) => {
            return pluginStart[key as keyof SLOPluginStartDependencies];
          }),
      };
    }) as SLORoutesDependencies['plugins'];

    registerDataProviders({ core, plugins, logger: this.logger });
    registerAlertContextProvider({
      core,
      nightshiftInvestigations: plugins.nightshiftInvestigations,
      logger: this.logger.get('nightshift'),
    });

    const resourceInstallState = new ResourceInstallState({
      installerFactory: async (retryOptions) => {
        const [coreStart] = await core.getStartServices();
        const settingsRepository = new DefaultSLOGlobalSettingsRepository(
          new SavedObjectsClient(
            coreStart.savedObjects.createInternalRepository([SO_SLO_GLOBAL_SETTINGS_TYPE])
          ),
          this.logger
        );
        return new DefaultResourceInstaller(
          coreStart.elasticsearch.client.asInternalUser,
          this.logger,
          { settingsRepository, now: () => new Date() },
          retryOptions
        );
      },
      lockManager,
      logger: this.logger,
    });

    resourceInstallState.ensureInstalled(DEFAULT_RETRY_OPTIONS).catch((err) => {
      this.logger.error(`Failed to install SLO common resources: ${err.message}`);
    });

    registerServerRoutes({
      core,
      dependencies: {
        corePlugins: core,
        plugins: mappedPlugins,
        resourceInstallState,
        config: {
          isServerless: this.isServerless,
          isCpsEnabled: this.isCpsEnabled,
          compositeSloSummaryTaskEnabled: this.config.compositeSloSummaryTaskEnabled,
          sliRetention: this.config.sliRetention,
        },
        getScopedClients: async ({ request, logger }) => {
          const [coreStart, pluginsStart] = await core.getStartServices();

          const internalSoClient = new SavedObjectsClient(
            coreStart.savedObjects.createInternalRepository()
          );

          const soClient = coreStart.savedObjects.getScopedClient(request, {
            includedHiddenTypes: [
              SO_SLO_TEMPLATE_TYPE,
              SO_SLO_COMPOSITE_TYPE,
              SO_SLO_GLOBAL_SETTINGS_TYPE,
            ],
          });
          const rawScopedClusterClient = coreStart.elasticsearch.client.asScoped(request);

          const uiSettingsClient = coreStart.uiSettings.asScopedToClient(soClient);

          const scopedClusterClient = await getScopedClusterClientWithInspect({
            scopedClusterClient: rawScopedClusterClient,
            uiSettingsClient,
            request,
            isDev: this.isDev,
          });

          const [dataViewsService, rulesClient, { id: spaceId }, racClient, isCpsAvailable] =
            await Promise.all([
              pluginsStart.dataViews.dataViewsServiceFactory(
                soClient,
                scopedClusterClient.asCurrentUser
              ),
              pluginsStart.alerting.getRulesClientWithRequest(request),
              pluginsStart.spaces?.spacesService.getActiveSpace(request) ?? { id: 'default' },
              pluginsStart.ruleRegistry.getRacClientWithRequest(request),
              this.isCpsEnabled ? (plugins.cps?.isTierEligible() ?? false) : false,
            ]);

          const repository = new DefaultSLODefinitionRepository(soClient, logger);
          const compositeRepository = new DefaultCompositeSLORepository(soClient, logger);
          const settingsRepository = new DefaultSLOSettingsRepository(soClient);
          const globalSettingsRepository = new DefaultSLOGlobalSettingsRepository(soClient, logger);
          const templateRepository = new DefaultSLOTemplateRepository(soClient);
          const esqlExecutionRepository = createEsqlExecutionRepository({
            coreStart,
            encryptedSavedObjects: pluginsStart.encryptedSavedObjects,
            logger,
            granting: { request, canEncrypt: plugins.encryptedSavedObjects.canEncrypt },
          });

          const transformManager = new TransformManager(
            new RollupTransformGenerator(
              createTransformGenerators(
                spaceId,
                dataViewsService,
                this.isServerless,
                isCpsAvailable
              )
            ),
            scopedClusterClient,
            logger,
            { transformType: 'rollup', retryOptions: REQUEST_RETRY_OPTIONS }
          );
          const summaryTransformManager = new TransformManager(
            new SummaryTransformGenerator(this.isServerless, isCpsAvailable),
            scopedClusterClient,
            logger,
            { transformType: 'summary', retryOptions: REQUEST_RETRY_OPTIONS }
          );

          return {
            scopedClusterClient,
            soClient,
            internalSoClient,
            dataViewsService,
            rulesClient,
            spaceId,
            isCpsAvailable,
            repository,
            compositeRepository,
            settingsRepository,
            globalSettingsRepository,
            templateRepository,
            esqlExecutionRepository,
            transformManager,
            summaryTransformManager,
            racClient,
            telemetry: telemetryService.getReporter(toEventOrigin(request)),
          };
        },
      },
      logger: this.logger,
      repository: getSloServerRouteRepository({
        isServerless: this.isServerless,
      }),
      isDev: this.isDev,
    });

    this.orphanSummaryCleanupTask = new OrphanSummaryCleanupTask({
      core,
      taskManager: plugins.taskManager,
      logFactory: this.initContext.logger,
      config: this.config,
    });

    this.tempSummaryCleanupTask = new TempSummaryCleanupTask({
      core,
      taskManager: plugins.taskManager,
      logFactory: this.initContext.logger,
      config: this.config,
    });

    this.staleInstancesCleanupTask = new StaleInstancesCleanupTask({
      core,
      taskManager: plugins.taskManager,
      logFactory: this.initContext.logger,
      config: this.config,
    });

    this.compositeSloSummaryTask = new CompositeSloSummaryTask({
      core,
      taskManager: plugins.taskManager,
      logFactory: this.initContext.logger,
      config: this.config,
    });

    this.resourcesReconcileTask = new ResourcesReconcileTask({
      core,
      taskManager: plugins.taskManager,
      logFactory: this.initContext.logger,
      resourceInstallState,
    });

    this.sliRetentionTask = new SliRetentionTask({
      core,
      taskManager: plugins.taskManager,
      logFactory: this.initContext.logger,
      config: this.config,
    });

    this.sliEmptyIndexCleanupTask = new SliEmptyIndexCleanupTask({
      core,
      taskManager: plugins.taskManager,
      logFactory: this.initContext.logger,
      config: this.config,
    });

    this.esqlRollupTask = new EsqlRollupTask({
      core,
      taskManager: plugins.taskManager,
      logFactory: this.initContext.logger,
      config: this.config,
    });

    new BulkDeleteTask({
      core,
      taskManager: plugins.taskManager,
      logFactory: this.initContext.logger,
      telemetryService,
    });

    new HealthScanTask({
      core,
      taskManager: plugins.taskManager,
      logFactory: this.initContext.logger,
      config: this.config,
    });

    registerOverviewEmbeddable(plugins.embeddable);
    registerErrorBudgetEmbeddable(plugins.embeddable);
    registerAlertsEmbeddable(plugins.embeddable);
    registerBurnRateEmbeddable(plugins.embeddable);

    return {};
  }

  public start(core: CoreStart, plugins: SLOPluginStartDependencies): SLOServerStart {
    const internalEsClient = core.elasticsearch.client.asInternalUser;

    this.orphanSummaryCleanupTask?.start(plugins).catch(() => {});
    this.tempSummaryCleanupTask?.start(plugins).catch(() => {});
    this.staleInstancesCleanupTask?.start(plugins).catch(() => {});
    this.compositeSloSummaryTask?.start(plugins).catch(() => {});
    this.resourcesReconcileTask?.start(plugins).catch(() => {});
    this.sliRetentionTask
      ?.start(plugins)
      .catch((e) => this.logger.error(`Failed to start the SLI retention task: ${e}`));
    this.sliEmptyIndexCleanupTask
      ?.start(plugins)
      .catch((e) => this.logger.error(`Failed to start the empty SLI index cleanup task: ${e}`));
    this.esqlRollupTask
      ?.start(plugins)
      .catch((e) => this.logger.error(`Failed to start the ES|QL rollup task: ${e}`));

    return {
      getSloClientWithRequest: async (request: KibanaRequest) => {
        const spaceId =
          (await plugins.spaces?.spacesService.getActiveSpace(request))?.id ?? 'default';

        return getSloClientWithRequest({
          request,
          soClient: core.savedObjects.getScopedClient(request),
          esClient: internalEsClient,
          scopedClusterClient: core.elasticsearch.client.asScoped(request),
          spaceId,
          logger: this.logger,
        });
      },
    };
  }
}
