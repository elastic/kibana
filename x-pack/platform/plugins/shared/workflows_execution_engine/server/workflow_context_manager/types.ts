/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginStartContract as ActionsPluginStartContract } from '@kbn/actions-plugin/server';
import type { CloudSetup } from '@kbn/cloud-plugin/server';
import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import type { SecretsPluginStart } from '@kbn/secrets-plugin/server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import type {
  ExecutionCredentialClientContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import type { WorkflowRepository } from '@kbn/workflows';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import type { WorkflowsExecutionEngineConfig } from '../config';
import type { WorkflowLogEvent } from '../repositories/logs_repository';
import type { StepExecutionRepository } from '../repositories/step_execution_repository';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import type { WorkflowSecrets } from '../secrets/workflow_secrets';
import type { WorkflowsExecutionEnginePluginStart } from '../types';

export interface ContextDependencies {
  cloudSetup: CloudSetup | undefined;
  coreStart: CoreStart;
  resolveUiamKeyCreator?: (request: KibanaRequest) => Promise<string>;
  authz?: SecurityPluginStart['authz'];
  actions: ActionsPluginStartContract;
  taskManager: TaskManagerStartContract;
  ownerCredentials?: ExecutionCredentialClientContract;
  workflowsExtensions: WorkflowsExtensionsServerPluginStart;
  config: WorkflowsExecutionEngineConfig;
  workflowRepository?: WorkflowRepository;
  workflowExecutionRepository?: WorkflowExecutionRepository;
  stepExecutionRepository?: StepExecutionRepository;
  workflowsExecutionEngine?: WorkflowsExecutionEnginePluginStart;
  spaceId?: string;
  request?: KibanaRequest;
  /** Undefined when the secrets plugin is not enabled. */
  secretsStart?: SecretsPluginStart;
  /** The secrets this task run uses. Undefined when its workflow references none. */
  workflowSecrets?: WorkflowSecrets;
}

/**
 * Interface for workflow context manager logging capabilities
 * Used by runtime manager to avoid circular dependencies
 *
 * Simplified interface focusing on actual logging needs
 */
export interface IWorkflowContextLogger {
  // Basic logging methods
  logInfo(message: string, additionalData?: Partial<WorkflowLogEvent>): void;
  logError(message: string, error?: Error, additionalData?: Partial<WorkflowLogEvent>): void;
  logWarn(message: string, additionalData?: Partial<WorkflowLogEvent>): void;
  logDebug(message: string, additionalData?: Partial<WorkflowLogEvent>): void;

  // Timing methods
  startTiming(event: WorkflowLogEvent): void;
  stopTiming(event: WorkflowLogEvent): void;

  // Workflow-level logging
  logWorkflowStart(): void;
  logWorkflowComplete(success?: boolean): void;

  // Step-level logging (no state management needed)
  logStepStart(stepId: string, stepName?: string): void;
  logStepComplete(stepId: string, stepName?: string, success?: boolean): void;
}
