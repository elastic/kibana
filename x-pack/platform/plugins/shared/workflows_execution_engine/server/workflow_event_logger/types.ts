/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SortOrder } from '@elastic/elasticsearch/lib/api/types';
import type { LogSearchResult, WorkflowLogEvent } from '../repositories/logs_repository';
import type { SecretScrubber } from '../secrets/secret_scrubber';

/**
 * Event Logger Service Interfaces
 */
export interface BaseLogsParams {
  // spaces
  spaceId?: string;
  // pagination
  sortField?: string;
  sortOrder?: SortOrder;
  page?: number;
  size?: number;
}

export interface SearchLogsParams extends BaseLogsParams {
  executionId?: string;
  stepExecutionId?: string;
  stepId?: string;
}

export interface ExecutionLogsParams extends BaseLogsParams {
  executionId: string;
}

export interface StepLogsParams extends BaseLogsParams {
  stepExecutionId: string;
  executionId: string;
}

export interface LogsByLevelParams extends BaseLogsParams {
  executionId?: string;
  level: string;
}

export interface IWorkflowLogsQueryService {
  getExecutionLogs(params: ExecutionLogsParams): Promise<LogSearchResult>;
  getStepLogs(params: StepLogsParams): Promise<LogSearchResult>;
  getLogsByLevel(params: LogsByLevelParams): Promise<LogSearchResult>;
  searchLogs(params: SearchLogsParams): Promise<LogSearchResult>;
  getRecentLogs(limit?: number): Promise<LogSearchResult>;
}

/**
 * Event Logger Interfaces
 */
export interface WorkflowEventLoggerContext {
  workflowId?: string;
  workflowName?: string;
  executionId?: string;
  stepExecutionId?: string;
  stepId?: string;
  stepName?: string;
  stepType?: string;
  spaceId?: string;
}

export interface WorkflowEventLoggerOptions {
  enableConsoleLogging?: boolean;
  /** Removes the secret values of the run from every event before it is logged or queued. */
  secretScrubber?: SecretScrubber;
}

export interface WorkflowEventFlushOptions {
  signal?: AbortSignal;
}

export interface IWorkflowEventLogger {
  logInfo(message: string, additionalData?: Partial<WorkflowLogEvent>): void;
  logError(message: string, error?: Error, additionalData?: Partial<WorkflowLogEvent>): void;
  logWarn(message: string, additionalData?: Partial<WorkflowLogEvent>): void;
  logDebug(message: string, additionalData?: Partial<WorkflowLogEvent>): void;
  startTiming(event: WorkflowLogEvent): void;
  stopTiming(event: WorkflowLogEvent): void;
  createStepLogger(
    stepExecutionId: string,
    stepId: string,
    stepName?: string,
    stepType?: string
  ): IWorkflowEventLogger;
}
