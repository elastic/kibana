/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup, KibanaRequest, Logger } from '@kbn/core/server';
import type { HttpResources } from '@kbn/core-http-resources-server';
import type { SecretProvidersClient, SecretsClient } from '@kbn/secrets-plugin/server';
import type { WorkflowManagementAuditLog } from './utils/workflow_audit_logging';
import type { WorkflowsManagementConfig } from '../../config';
import type { WorkflowsRouter } from '../../types';
import type { WorkflowsManagementApi } from '../workflows_management_api';
import type { WorkflowsService } from '../workflows_management_service';

export interface RouteDependencies {
  router: WorkflowsRouter;
  /** Serves the app shell of a workflow page. */
  httpResources: HttpResources;
  api: WorkflowsManagementApi;
  workflowsService: WorkflowsService;
  config: WorkflowsManagementConfig;
  logger: Logger;
  audit: WorkflowManagementAuditLog;
  analytics: AnalyticsServiceSetup;
  /** Returns the secrets client of the request's space. Undefined while secrets are disabled. */
  getSecretsClient?: (request: KibanaRequest) => Promise<SecretsClient>;
  /**
   * Returns the secret providers client of the request's space. Undefined while secrets are
   * disabled.
   */
  getSecretProvidersClient?: (request: KibanaRequest) => Promise<SecretProvidersClient>;
}

export type RouteHandler = (deps: RouteDependencies) => void;
