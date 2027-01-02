/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type {
  CoreSetup,
  CoreStart,
  Logger,
  Plugin,
  PluginInitializerContext,
} from '@kbn/core/server';

import { registerHitlLifecycleAuditor } from '@kbn/workflows-execution-engine/server';
import { defineRoutes } from './api/routes';
import { WorkflowManagementAuditLog } from './api/routes/utils/workflow_audit_logging';
import { WorkflowsManagementApi } from './api/workflows_management_api';
import { WorkflowsService } from './api/workflows_management_service';
import { AvailabilityUpdater } from './availability';
import {
  createManagedWorkflowsSystemApiProvider,
  createWorkflowsClientProvider,
} from './client/workflows_client';
import type { WorkflowsManagementConfig } from './config';
import {
  getWorkflowsConnectorAdapter,
  getConnectorType as getWorkflowsConnectorType,
} from './connectors/workflows';
import { ExecutionDataViewsBootstrap } from './execution_data_views_bootstrap';
import { getWorkflowsManagementFeatureConfig } from './features';
import { registerFormEventTypes } from './forms/form_events';
import { registerFormsUsageCollector } from './forms/form_usage_collector';
import { registerFormsUsageTask, scheduleFormsUsageTask } from './forms/form_usage_task';
import { WorkflowFormsService } from './forms/workflow_forms_service';
import { registerLibraryEventTypes, registerLibraryUsageCollector } from './library';
import { registerOwnerCredentialOwner } from './services/owner_credential_provider';
import { registerConnectorEventTriggers } from './triggers/register_connector_event_triggers';
import type {
  WorkflowsRequestHandlerContext,
  WorkflowsServerPluginSetup,
  WorkflowsServerPluginSetupDeps,
  WorkflowsServerPluginStart,
  WorkflowsServerPluginStartDeps,
} from './types';
import { registerUISettings } from './ui_settings';
import { SECRETS_CAPABILITIES_ID } from '../common';
import { stepSchemas } from '../common/step_schemas';

export class WorkflowsPlugin implements Plugin<
  WorkflowsServerPluginSetup,
  WorkflowsServerPluginStart,
  WorkflowsServerPluginSetupDeps,
  WorkflowsServerPluginStartDeps
> {
  private readonly logger: Logger;
  private config: WorkflowsManagementConfig;
  private readonly kibanaVersion: string;
  private availabilityUpdater: AvailabilityUpdater | null = null;
  private api: WorkflowsManagementApi | null = null;
  private workflowsService: WorkflowsService | null = null;
  private executionDataViewsBootstrap: ExecutionDataViewsBootstrap | null = null;
  private audit: WorkflowManagementAuditLog | null = null;
  private unregisterHitlLifecycleAuditor: (() => void) | null = null;
  private formsService?: WorkflowFormsService;

  constructor(initializerContext: PluginInitializerContext<WorkflowsManagementConfig>) {
    this.logger = initializerContext.logger.get();
    this.config = initializerContext.config.get<WorkflowsManagementConfig>();
    this.kibanaVersion = initializerContext.env.packageInfo.version;
  }

  public setup(
    core: CoreSetup<WorkflowsServerPluginStartDeps>,
    plugins: WorkflowsServerPluginSetupDeps
  ) {
    this.logger.debug('Workflows Management: Setup');

    registerUISettings(core, plugins, { formsEnabled: this.config.forms.enabled });
    const ownerCredentials = plugins.taskManager
      ? registerOwnerCredentialOwner(plugins.taskManager)
      : undefined;
    if (ownerCredentials) {
      plugins.workflowsExecutionEngine?.registerOwnerCredentialClient(ownerCredentials);
    }
    registerLibraryEventTypes(core.analytics);
    const usageCounter = plugins.usageCollection?.createUsageCounter('workflowsManagement');
    if (plugins.usageCollection) {
      registerLibraryUsageCollector({
        usageCollection: plugins.usageCollection,
        libraryConfig: this.config.library,
        getStartServices: core.getStartServices,
      });
    }

    plugins.features?.registerKibanaFeature(
      getWorkflowsManagementFeatureConfig({
        forms: this.config.forms.enabled,
        secrets: plugins.secrets !== undefined,
      })
    );
    // Not a privilege: tells the editor of every user whether secrets are enabled, to suggest and check them.
    core.capabilities.registerProvider(() => ({
      [SECRETS_CAPABILITIES_ID]: { enabled: plugins.secrets !== undefined },
    }));

    // `workflow-form` is a work-in-progress saved object type: it is registered only with
    // `workflowsManagement.forms.enabled`, so its shape can change until forms graduate.
    // See docs/extend/key-concepts/saved-objects/validate.md#saved-objects-wip-types-scenario-b.
    // TODO: register unconditionally when forms graduate.
    if (this.config.forms.enabled) {
      this.formsService = new WorkflowFormsService();
      this.formsService.setup({
        savedObjects: core.savedObjects,
        encryptedSavedObjects: plugins.encryptedSavedObjects,
        usageCounter,
      });
      if (plugins.usageCollection) {
        registerFormsUsageCollector({
          usageCollection: plugins.usageCollection,
          getStartServices: core.getStartServices,
        });
      }
      registerFormEventTypes(core.analytics);
    }

    this.logger.debug('Workflows Management: Creating workflows service');

    const workflowsService = new WorkflowsService(
      core,
      plugins,
      this.logger,
      this.kibanaVersion,
      this.formsService,
      this.config.runAsModes.enabled,
      ownerCredentials
    );
    this.workflowsService = workflowsService;

    if (this.config.forms.enabled && plugins.taskManager) {
      registerFormsUsageTask({
        taskManager: plugins.taskManager,
        getStartServices: core.getStartServices,
        createCheckForm: () =>
          workflowsService.createFormUsageCheck({ isWorkflowsOffered: this.config.available }),
        logger: this.logger.get('forms'),
      });
    }

    const api = new WorkflowsManagementApi(workflowsService, this.config.available, this.logger);
    this.api = api;

    if (plugins.actions) {
      plugins.actions.registerType(getWorkflowsConnectorType(api));

      if (plugins.alerting) {
        plugins.alerting.registerConnectorAdapter(getWorkflowsConnectorAdapter());
      }

      registerConnectorEventTriggers({
        inboundEventsEnabled: plugins.actions
          .getActionsConfigurationUtilities()
          .isInboundEventsEnabled(),
        registerTriggerDefinition: (definition) =>
          plugins.workflowsExtensions.registerTriggerDefinition(definition),
      });
    }

    plugins.workflowsExtensions.registerWorkflowsClientProvider(
      createWorkflowsClientProvider(workflowsService, this.config, this.logger, api)
    );
    plugins.workflowsExtensions.registerManagedWorkflowsSystemApiProvider(
      createManagedWorkflowsSystemApiProvider(workflowsService, this.config, this.logger)
    );

    const router = core.http.createRouter<WorkflowsRequestHandlerContext>();
    const audit = new WorkflowManagementAuditLog({ service: workflowsService });
    this.audit = audit;
    api.setAuditLog(audit);

    defineRoutes({
      router,
      httpResources: core.http.resources,
      config: this.config,
      logger: this.logger,
      api,
      workflowsService,
      audit,
      analytics: core.analytics,
      usageCounter,
      getSecretsClient: plugins.secrets
        ? async (request) => {
            const [, { secrets, spaces: spacesStart }] = await core.getStartServices();
            if (!secrets) {
              throw new Error('The secrets plugin is set up but did not start');
            }
            // Route authorization checks the privileges of the space in the URL, not that it
            // exists. Throws a not found error for a space that does not exist.
            await spacesStart.spacesService.getActiveSpace(request);
            return secrets.getClient({ request });
          }
        : undefined,
    });

    core.http.registerRouteHandlerContext<WorkflowsRequestHandlerContext, 'workflowsManagement'>(
      'workflowsManagement',
      async (_context, request) => {
        const [coreStart, startPlugins] = await core.getStartServices();
        if (this.executionDataViewsBootstrap === null) {
          this.executionDataViewsBootstrap = new ExecutionDataViewsBootstrap(
            startPlugins.dataViews,
            this.logger.get('executionDataViewsBootstrap')
          );
        }

        const spaceId = request.spaceId;
        const savedObjectsClient = coreStart.savedObjects
          .getUnsafeInternalClient()
          .asScopedToNamespace(spaceId);

        this.executionDataViewsBootstrap.ensureForSpaceFireAndForget(
          spaceId,
          savedObjectsClient,
          coreStart.elasticsearch.client.asInternalUser
        );
      }
    );

    return {
      management: api,
    };
  }

  public start(core: CoreStart, plugins: WorkflowsServerPluginStartDeps) {
    this.logger.debug('Workflows Management: Start');
    this.workflowsService?.setStopping(false);

    stepSchemas.initialize(plugins.workflowsExtensions);
    if (this.config.forms.enabled) {
      void scheduleFormsUsageTask(plugins.taskManager, this.logger.get('forms'));
    }

    if (this.api) {
      this.availabilityUpdater = new AvailabilityUpdater({
        licensing: plugins.licensing,
        config: this.config,
        api: this.api,
        logger: this.logger,
      });
    }

    if (this.audit) {
      const audit = this.audit;
      this.unregisterHitlLifecycleAuditor = registerHitlLifecycleAuditor((event) => {
        switch (event.type) {
          case 'waiting':
            audit.logHitlWaiting(undefined, {
              executionId: event.executionId,
              stepExecutionId: event.stepExecutionId,
              stepType: event.stepType,
            });
            break;
          case 'timed_out':
            audit.logHitlTimedOut(undefined, {
              executionId: event.executionId,
              stepExecutionId: event.stepExecutionId,
              stepType: event.stepType,
            });
            break;
          case 'canceled':
            audit.logExecutionCanceled(undefined, {
              executionId: event.executionId,
              channel: 'system',
            });
            break;
        }
      });
    }

    if (this.workflowsService) {
      // Managed workflow owners register through workflows_extensions because owner
      // plugins cannot depend on workflows_management. Pass the setup-time owner
      // snapshot into workflows_management for storage reconciliation.
      const registeredOwnerPluginIds = plugins.workflowsExtensions.getManagedWorkflowPluginIds();
      // Safe to run in the background: this cleanup only removes docs for owners
      // missing from the setup-time registry, so it cannot race valid start installs.
      void this.runGlobalOrphanCleanup(registeredOwnerPluginIds);
    }

    this.logger.debug('Workflows Management: Started');

    return {};
  }

  private async runGlobalOrphanCleanup(registeredOwnerPluginIds: string[]): Promise<void> {
    try {
      await this.workflowsService?.cleanupUnregisteredOrphans(registeredOwnerPluginIds);
    } catch (error) {
      this.logger.error(
        'Workflows Management: Failed to complete global orphan cleanup for unregistered workflows',
        { error }
      );
    }
  }

  public stop() {
    this.unregisterHitlLifecycleAuditor?.();
    this.unregisterHitlLifecycleAuditor = null;
    this.workflowsService?.setStopping(true);
    this.availabilityUpdater?.stop();
  }
}
