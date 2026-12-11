/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ActionsApiRequestHandlerContext,
  PluginSetupContract as ActionsPluginSetupContract,
  PluginStartContract as ActionsPluginStartContract,
} from '@kbn/actions-plugin/server';
import type {
  AlertingApiRequestHandlerContext,
  AlertingServerSetup,
  AlertingServerStart,
} from '@kbn/alerting-plugin/server';
import type { CustomRequestHandlerContext, IRouter } from '@kbn/core/server';
import type { DataViewsServerPluginStart } from '@kbn/data-views-plugin/server';
import type {
  EncryptedSavedObjectsPluginSetup,
  EncryptedSavedObjectsPluginStart,
} from '@kbn/encrypted-saved-objects-plugin/server';
import type { FeaturesPluginSetup } from '@kbn/features-plugin/server';

import type { InboxPluginSetup } from '@kbn/inbox-plugin/server';
import type {
  LicensingApiRequestHandlerContext,
  LicensingPluginStart,
} from '@kbn/licensing-plugin/server';
import type { SecretsPluginSetup, SecretsPluginStart } from '@kbn/secrets-plugin/server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import type { ServerlessServerSetup } from '@kbn/serverless/server/types';
import type { SpacesPluginSetup, SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type {
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import type { UsageCollectionSetup } from '@kbn/usage-collection-plugin/server';
import type { WorkflowsApiRequestHandlerContext } from '@kbn/workflows/server/types';
import type {
  WorkflowsExecutionEnginePluginSetup,
  WorkflowsExecutionEnginePluginStart,
} from '@kbn/workflows-execution-engine/server';
import type {
  WorkflowsExtensionsServerPluginSetup,
  WorkflowsExtensionsServerPluginStart,
} from '@kbn/workflows-extensions/server';
import type { WorkflowsManagementApi } from './api/workflows_management_api';

export interface WorkflowsServerPluginSetup {
  management: WorkflowsManagementApi;
}

// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface WorkflowsServerPluginStart {}

export interface WorkflowsServerPluginSetupDeps {
  features?: FeaturesPluginSetup;
  taskManager?: TaskManagerSetupContract;
  actions?: ActionsPluginSetupContract;
  alerting?: AlertingServerSetup;
  spaces: SpacesPluginSetup;
  encryptedSavedObjects: EncryptedSavedObjectsPluginSetup;
  serverless?: ServerlessServerSetup;
  workflowsExtensions: WorkflowsExtensionsServerPluginSetup;
  workflowsExecutionEngine: WorkflowsExecutionEnginePluginSetup;
  /**
   * Optional Inbox plugin. When present, Workflows registers itself as the
   * `workflows` source so paused `waitForInput` steps surface in the
   * cross-cutting Inbox UI / MCP / API.
   */
  inbox?: InboxPluginSetup;
  usageCollection?: UsageCollectionSetup;
  /** Present only while the secrets plugin is enabled. */
  secrets?: SecretsPluginSetup;
}

export interface WorkflowsServerPluginStartDeps {
  taskManager: TaskManagerStartContract;
  workflowsExecutionEngine: WorkflowsExecutionEnginePluginStart;
  actions: ActionsPluginStartContract;
  security?: SecurityPluginStart;
  spaces: SpacesPluginStart;
  workflowsExtensions: WorkflowsExtensionsServerPluginStart;
  licensing: LicensingPluginStart;
  dataViews: DataViewsServerPluginStart;
  encryptedSavedObjects: EncryptedSavedObjectsPluginStart;
  alerting?: AlertingServerStart;
  /** Present only while the secrets plugin is enabled. */
  secrets?: SecretsPluginStart;
}

export type WorkflowsManagementRequestHandlerContext = Promise<void>;

export type WorkflowsRequestHandlerContext = CustomRequestHandlerContext<{
  workflows: WorkflowsApiRequestHandlerContext;
  actions: ActionsApiRequestHandlerContext;
  alerting: AlertingApiRequestHandlerContext;
  licensing: LicensingApiRequestHandlerContext;
  workflowsManagement: WorkflowsManagementRequestHandlerContext;
}>;

export type WorkflowsRouter = IRouter<WorkflowsRequestHandlerContext>;
