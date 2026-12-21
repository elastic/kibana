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
  PluginInitializerContext,
  Plugin as PluginType,
} from '@kbn/core/server';
import type {
  PluginSetupContract as ActionsPluginSetup,
  PluginStartContract as ActionsPluginStart,
} from '@kbn/actions-plugin/server';
import type { AlertingServerSetup, AlertingServerStart } from '@kbn/alerting-v2-plugin/server';
import type { ApmDataAccessPluginSetup } from '@kbn/apm-data-access-plugin/server';
import type { CPSServerSetup } from '@kbn/cps/server';
import type { EncryptedSavedObjectsPluginSetup } from '@kbn/encrypted-saved-objects-plugin/server';
import type { FeaturesPluginSetup } from '@kbn/features-plugin/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import { registerRoutes } from '@kbn/server-route-repository';
import type { SharePluginSetup } from '@kbn/share-plugin/server';
import type {
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import type {
  WorkflowsExtensionsServerPluginSetup,
  WorkflowsExtensionsServerPluginStart,
} from '@kbn/workflows-extensions/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import {
  DIGITAL_EXPERIENCE_VIEW_ARTIFACT_TYPE,
  digitalExperienceViewArtifactDataSchema,
} from '../common/alert_artifact';
import { DigitalExperienceLocatorDefinition } from '../common/locator';
import type { DigitalExperienceConfig } from './config';
import { describeError } from './lib/helpers/errors';
import { getIndices } from './lib/helpers/get_indices';
import { getSummariesReachFor } from './lib/helpers/get_summaries_reach_for';
import { MANAGED_WORKFLOW_OWNER } from './lib/report/scheduled_reports_service';
import { registerDigitalExperienceFeature } from './register_feature';
import { getGlobalDigitalExperienceServerRouteRepository } from './routes/get_global_digital_experience_route_repository';
import {
  applicationSettingsSavedObjectType,
  sessionsSettingsSavedObjectType,
} from './saved_objects';
import { savedViewSavedObjectType } from './saved_objects/saved_view';
import { settingsSavedObjectType } from './saved_objects/settings';
import { SESSIONS_PLATFORMS } from './services/sessions/sessions_platforms';
import { createSessionsSetUpBackoff } from './services/sessions/sessions_set_up_backoff';
import { createSessionsSettingsGetter } from './services/sessions/sessions_settings';
import { registerSessionsRetentionTask } from './services/sessions/sessions_retention_task';
import { registerSessionsTask } from './services/sessions/sessions_task';
import { getScorecardReportStepDefinition } from './step_types/get_scorecard_report_step';
import { renderScorecardPdfStepDefinition } from './step_types/render_scorecard_pdf_step';

interface DigitalExperienceSetupDeps {
  features: FeaturesPluginSetup;
  share: SharePluginSetup;
  /** Optional: only the Classic RUM source (stateful) needs it. */
  apmDataAccess?: ApmDataAccessPluginSetup;
  /** Optional: only its presence is read, as the Classic RUM source needs it. */
  ux?: unknown;
  /** Optional: says whether cross-project search is on, which routes the searches by space. */
  cps?: CPSServerSetup;
  /** Optional: it runs the summaries task, so sessions need it. */
  taskManager?: TaskManagerSetupContract;
  /** Optional: without it, or without an encryption key, the task's API key can't be stored. */
  encryptedSavedObjects?: EncryptedSavedObjectsPluginSetup;
  /** Optional: validates scheduled report recipient email allowlists. */
  actions?: ActionsPluginSetup;
  /** Optional: the scorecard step and managed reports are only registered where Workflows is. */
  workflowsExtensions?: WorkflowsExtensionsServerPluginSetup;
  /** Optional: manages schedule enablement and execution history. */
  workflowsManagement?: WorkflowsServerPluginSetup;
  /** Optional: registers the Digital Experience alert rule artifact type. */
  alertingVTwo?: AlertingServerSetup;
}

interface DigitalExperienceStartDeps {
  taskManager?: TaskManagerStartContract;
  /** Optional: checks the manage sessions privilege in all spaces. */
  security?: SecurityPluginStart;
  actions?: ActionsPluginStart;
  licensing?: LicensingPluginStart;
  workflowsExtensions?: WorkflowsExtensionsServerPluginStart;
  alertingVTwo?: AlertingServerStart;
}

export class Plugin implements PluginType<
  void,
  void,
  DigitalExperienceSetupDeps,
  DigitalExperienceStartDeps
> {
  private readonly logger: Logger;
  private readonly config: DigitalExperienceConfig;
  /** Set at start, for the retention task: it reads the summaries tasks before deleting. */
  private taskManagerStart?: TaskManagerStartContract;

  constructor(private readonly initializerContext: PluginInitializerContext) {
    this.logger = initializerContext.logger.get();
    this.config = initializerContext.config.get<DigitalExperienceConfig>();
  }

  public setup(core: CoreSetup<DigitalExperienceStartDeps>, plugins: DigitalExperienceSetupDeps) {
    registerDigitalExperienceFeature(plugins.features);
    // Always registered, not behind a setting, so the saved objects check sees the type.
    core.savedObjects.registerType(savedViewSavedObjectType);
    core.savedObjects.registerType(settingsSavedObjectType);
    core.savedObjects.registerType(applicationSettingsSavedObjectType);
    core.savedObjects.registerType(sessionsSettingsSavedObjectType);
    // A short URL names its locator, and the server looks it up to create one.
    plugins.share.url.locators.create(new DigitalExperienceLocatorDefinition());

    plugins.alertingVTwo?.registerArtifactType({
      type: DIGITAL_EXPERIENCE_VIEW_ARTIFACT_TYPE,
      dataSchema: digitalExperienceViewArtifactDataSchema,
    });

    plugins.workflowsExtensions?.registerManagedWorkflowOwner(MANAGED_WORKFLOW_OWNER);
    plugins.workflowsExtensions?.registerStepDefinition(
      getScorecardReportStepDefinition(
        this.logger,
        async () => {
          const [, pluginsStart] = await core.getStartServices();
          return pluginsStart.security?.authz;
        },
        async (request) => {
          const [coreStart, pluginsStart] = await core.getStartServices();
          const isCrossProjectSearch = plugins.cps?.getCpsEnabled() === true;
          const indices = await getIndices(
            Promise.resolve({
              savedObjects: { client: coreStart.savedObjects.getScopedClient(request) },
              elasticsearch: {
                client: { asInternalUser: coreStart.elasticsearch.client.asInternalUser },
              },
              isCrossProjectSearch,
            }),
            this.logger
          );
          const summaries = await getSummariesReachFor({
            indices,
            getSessionsServices: async () => ({ taskManager: pluginsStart.taskManager }),
            logger: this.logger,
          });
          // As the routes do under cross-project search: the user's client routed by the space.
          return isCrossProjectSearch
            ? {
                indices,
                summaries,
                esClient: coreStart.elasticsearch.client.asScoped(request, {
                  projectRouting: 'space',
                }).asCurrentUser,
              }
            : { indices, summaries };
        }
      )
    );
    plugins.workflowsExtensions?.registerStepDefinition(renderScorecardPdfStepDefinition());

    const { taskManager, encryptedSavedObjects } = plugins;
    const canEncrypt = encryptedSavedObjects?.canEncrypt === true;
    if (taskManager && encryptedSavedObjects) {
      // Task Manager stores the summaries task's API key encrypted.
      taskManager.registerCanEncryptedSavedObjects(encryptedSavedObjects.canEncrypt);
    }

    // kibana.yml's settings are the defaults; the ones saved in the app win.
    const getSessionsSettings = createSessionsSettingsGetter({
      core,
      defaults: this.config.sessions,
      logger: this.logger,
    });

    const { buildFlavor } = this.initializerContext.env.packageInfo;
    registerRoutes({
      core,
      logger: this.logger,
      repository: getGlobalDigitalExperienceServerRouteRepository(),
      dependencies: {
        plugins: { apmDataAccess: plugins.apmDataAccess },
        isServerless: buildFlavor === 'serverless',
        isUxEnabled: plugins.ux !== undefined,
        sessionsSettingsDefaults: this.config.sessions,
        getSessionsSettings,
        sessionsSetUpBackoff: createSessionsSetUpBackoff(),
        isCrossProjectSearch: () => plugins.cps?.getCpsEnabled() === true,
        getCpsScopedClient: async (request: KibanaRequest) => {
          const [coreStart] = await core.getStartServices();
          return coreStart.elasticsearch.client.asScoped(request, { projectRouting: 'space' });
        },
        getSessionsServices: async () => {
          const [, pluginsStart] = await core.getStartServices();
          return {
            taskManager: pluginsStart.taskManager,
            canEncrypt,
            authz: pluginsStart.security?.authz,
          };
        },
        getScheduledReportsServices: async () => {
          const [, pluginsStart] = await core.getStartServices();
          const { actions, licensing, workflowsExtensions } = pluginsStart;
          const actionsConfigUtils = plugins.actions?.getActionsConfigurationUtilities();
          return {
            workflowsExtensions,
            workflowsManagement: plugins.workflowsManagement?.management,
            actions,
            licensing,
            validateEmailAddresses: actionsConfigUtils
              ? (addresses: string[]) => actionsConfigUtils.validateEmailAddresses(addresses)
              : undefined,
            // Init per call because the managed client captures license availability at init time.
            getManagedWorkflowsClient: async () =>
              workflowsExtensions?.initManagedWorkflowsClient(MANAGED_WORKFLOW_OWNER),
          };
        },
        getAlertsServices: async () => {
          const [coreStart, pluginsStart] = await core.getStartServices();
          return {
            alertingVTwo: pluginsStart.alertingVTwo,
            publicBaseUrl: coreStart.http.basePath.publicBaseUrl,
          };
        },
      },
      runDevModeChecks: this.initializerContext.env.mode.dev,
    });

    if (taskManager) {
      // Every platform's task runs with the same settings.
      SESSIONS_PLATFORMS.forEach((platform) =>
        registerSessionsTask({
          platform,
          core,
          logger: this.logger,
          taskManager,
          configuredConcurrency: this.config.sessions.concurrency,
          getSettings: getSessionsSettings,
        })
      );
      // One for every platform: deleting is the same work whichever built the week.
      registerSessionsRetentionTask({
        core,
        logger: this.logger,
        taskManager,
        getSettings: getSessionsSettings,
        getTaskManager: () => this.taskManagerStart,
      });
    }
  }

  public start(_core: CoreStart, plugins: DigitalExperienceStartDeps) {
    this.taskManagerStart = plugins.taskManager;
    if (plugins.workflowsExtensions) {
      // Signals startup completion so Workflows runs auto-upgrades for dynamic report instances.
      void plugins.workflowsExtensions
        .initManagedWorkflowsClient(MANAGED_WORKFLOW_OWNER)
        .then((client) => client.ready())
        .catch((error) => {
          this.logger.warn(
            `Could not initialize Digital Experience managed workflows: ${describeError(error)}`
          );
        });
    }
  }

  public stop() {}
}
