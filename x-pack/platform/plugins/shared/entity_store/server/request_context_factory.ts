/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type { KibanaRequest } from '@kbn/core/server';
import type {
  EntityStoreApiRequestHandlerContext,
  EntityStoreCoreSetup,
  EntityStoreRequestHandlerContext,
} from './types';
import { AssetManagerClient } from './domain/asset_manager';
import { EntityMaintainersClient } from './domain/entity_maintainers';
import {
  FeatureFlags,
  getLegacySecurityAssetsMigrationFlag,
  isDualProcessEnabled,
} from './infra/feature_flags';
import { EngineDescriptorClient, EntityStoreGlobalStateClient } from './domain/saved_objects';
import { LogsExtractionClient } from './domain/logs_extraction';
import { HistorySnapshotClient } from './domain/history_snapshot';
import { SystemEventsWriter, createSystemEventsDashboardClient } from './domain/system_events';
import { CRUDClient } from './domain/crud';
import { EntityMetadataClient } from './domain/entity_metadata';
import { RelationshipsClient } from './domain/relationships';
import { ResolutionClient } from './domain/resolution';
import { ResolutionRulesClient } from './domain/resolution/rules';
import { CustomResolutionRulesClient } from './domain/resolution/rules';
import type { TelemetryReporter } from './telemetry/events';
import { createWorkflowTriggerEmitter } from './workflow/create_workflow_trigger_emitter';
import { PLUGIN_ID } from '../common';

interface EntityStoreApiRequestHandlerContextDeps {
  coreSetup: EntityStoreCoreSetup;
  context: Omit<EntityStoreRequestHandlerContext, 'entityStore'>;
  logger: Logger;
  request: KibanaRequest;
  isServerless: boolean;
  analytics: TelemetryReporter;
}

export async function createRequestHandlerContext({
  logger,
  context,
  coreSetup,
  request,
  isServerless,
  analytics,
}: EntityStoreApiRequestHandlerContextDeps): Promise<EntityStoreApiRequestHandlerContext> {
  const core = await context.core;
  const [coreStart, startPlugins] = await coreSetup.getStartServices();
  const taskManagerStart = startPlugins.taskManager;

  const namespace = startPlugins.spaces.spacesService.getSpaceId(request);
  const emitEvent = createWorkflowTriggerEmitter({
    getWorkflowsClient: () => startPlugins.workflowsExtensions.getClient(request),
    logger,
    context: `namespace "${namespace}"`,
  });

  const dataViewsService = await startPlugins.dataViews.dataViewsServiceFactory(
    core.savedObjects.client,
    core.elasticsearch.client.asInternalUser,
    request
  );

  const engineDescriptorClient = new EngineDescriptorClient(
    core.savedObjects.client,
    namespace,
    logger
  );

  const globalStateClient = new EntityStoreGlobalStateClient(
    core.savedObjects.client,
    namespace,
    logger
  );

  const esClient = core.elasticsearch.client.asCurrentUser;
  const cpsClient = coreStart.elasticsearch.client.asScoped(request, {
    projectRouting: 'space',
  }).asCurrentUser;

  const crudClient = new CRUDClient({
    logger,
    esClient,
    namespace,
    emitWorkflowTriggerEvent: emitEvent,
  });
  const entityMetadataClient = new EntityMetadataClient({
    logger,
    esClient: core.elasticsearch.client.asInternalUser,
    namespace,
  });
  const logsExtractionClient = new LogsExtractionClient({
    logger,
    namespace,
    esClient: isServerless ? cpsClient : esClient,
    dataViewsService,
    engineDescriptorClient,
    globalStateClient,
  });

  const systemEventsWriter = new SystemEventsWriter({
    esClient: core.elasticsearch.client.asInternalUser,
    logger,
    namespace,
  });

  const historySnapshotClient = new HistorySnapshotClient({
    logger,
    esClient,
    internalEsClient: core.elasticsearch.client.asInternalUser,
    namespace,
    globalStateClient,
    taskManager: taskManagerStart,
    systemEventsWriter,
  });

  return {
    core,
    logger,
    assetManagerClient: new AssetManagerClient({
      logger,
      esClient: core.elasticsearch.client.asCurrentUser,
      internalEsClient: core.elasticsearch.client.asInternalUser,
      taskManager: taskManagerStart,
      engineDescriptorClient,
      globalStateClient,
      namespace,
      isServerless,
      logsExtractionClient,
      security: startPlugins.security,
      analytics,
      savedObjectsClient: core.savedObjects.client,
      isLegacySecurityAssetsMigrationEnabled: () =>
        getLegacySecurityAssetsMigrationFlag(coreStart.featureFlags),
      isDualProcessEnabled: () => isDualProcessEnabled(coreStart.featureFlags),
      systemEventsDashboard: createSystemEventsDashboardClient({
        savedObjects: coreStart.savedObjects,
        namespace,
        logger,
      }),
      systemEventsWriter,
    }),
    entityMaintainersClient: new EntityMaintainersClient({
      logger,
      taskManager: taskManagerStart,
      namespace,
      analytics,
      coreStart,
      licensing: startPlugins.licensing,
    }),
    crudClient,
    entityMetadataClient,
    relationshipsClient: new RelationshipsClient({
      logger,
      esClient: core.elasticsearch.client.asCurrentUser,
      namespace,
    }),
    resolutionClient: new ResolutionClient({
      logger,
      esClient: core.elasticsearch.client.asCurrentUser,
      namespace,
      analytics,
    }),
    entityResolutionRuleClient: new ResolutionRulesClient(
      core.savedObjects.client,
      namespace,
      logger
    ),
    customResolutionRulesClient: new CustomResolutionRulesClient({
      soClient: core.savedObjects.client,
      esClient: core.elasticsearch.client.asCurrentUser,
      spaceId: namespace,
      logger,
    }),
    featureFlags: new FeatureFlags(core.uiSettings.client),
    isDualProcessEnabled: () => isDualProcessEnabled(coreStart.featureFlags),
    logsExtractionClient,
    historySnapshotClient,
    systemEventsWriter,
    security: startPlugins.security,
    namespace,
    analytics,
    isServerless,
    areServiceAccountsEnabled: () => coreStart.security.serviceAccounts.isEnabled(),
    getWorkflowsClient: () => startPlugins.workflowsExtensions.getClient(request),
    getManagedWorkflowsClient: () =>
      startPlugins.workflowsExtensions.initManagedWorkflowsClient(PLUGIN_ID),
  };
}
