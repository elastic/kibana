/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  BulkCreateWorkflowsCommand,
  ExecutionStatus,
  ExecutionType,
  UpdatedWorkflowResponseDto,
  WorkflowDetailDto,
  WorkflowExecutionSortField,
  WorkflowExecutionSortOrder,
  WorkflowsEventsLogDocumentSource,
  WorkflowsSearchParams,
} from '@kbn/workflows';
import type { Template } from '@kbn/workflows-library';

export interface BulkCreateWorkflowsParams {
  workflows: BulkCreateWorkflowsCommand['workflows'];
  overwrite?: boolean;
}
export interface BulkCreateWorkflowsResponse {
  created: WorkflowDetailDto[];
  failed: Array<{ index: number; id: string; error: string }>;
}

export interface BulkDeleteWorkflowsResponse {
  total: number;
  deleted: number;
  failures: Array<{ id: string; error: string }>;
}

export interface CreateWorkflowParams {
  [key: string]: unknown;
}

export interface UpdateWorkflowParams {
  [key: string]: unknown;
}

export interface MgetWorkflowsParams {
  ids: string[];
  source?: string[];
}

export interface GetTriggerQuotaUsageParams {
  ids: string[];
  signal?: AbortSignal;
}

export interface CheckWorkflowIdConflictsParams {
  workflows: BulkCreateWorkflowsParams['workflows'];
}

export interface CheckWorkflowIdConflictsResponse {
  existingIds: string[];
}

export interface ValidateWorkflowParams {
  yaml: string;
}

export interface ExportWorkflowsParams {
  ids: string[];
}

export interface ExportWorkflowsResponse {
  entries: Array<{ id: string; yaml: string }>;
  manifest: { exportedCount: number; exportedAt: string; version: string };
}

export interface GetAggsParams {
  fields: string[];
  managed?: WorkflowsSearchParams['managed'];
}

export interface GetSchemaParams {
  loose: boolean;
}

export interface RunWorkflowOptions {
  inputs: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface TestWorkflowParams {
  workflowId?: string;
  workflowYaml?: string;
  inputs: Record<string, unknown>;
  debug?: {
    enabled: boolean;
    breakpoints?: string[];
  };
}

interface ExecutionIdentityFilters {
  ranAsProfileUid?: string;
  ranAsServiceAccountId?: string;
  runAsMode?: 'owner' | 'initiator' | 'service_account';
}

export interface SearchExecutionsParams extends ExecutionIdentityFilters {
  kql?: string;
  statuses?: ExecutionStatus[];
  executionTypes?: ExecutionType[];
  executedBy?: string[];
  concurrencyGroupKey?: string;
  startedAfter?: string;
  startedBefore?: string;
  finishedAfter?: string;
  finishedBefore?: string;
  sortField?: string;
  sortOrder?: 'asc' | 'desc';
  page?: number;
  size?: number;
  trackTotalHits?: boolean;
}

export interface GetWorkflowExecutionsParams extends ExecutionIdentityFilters {
  statuses?: ExecutionStatus[];
  executionTypes?: ExecutionType[];
  executedBy?: string[];
  runName?: string;
  omitStepRuns?: boolean;
  /** Datemath lower bound for filtering executions by finishedAt (applied to finishedAt). */
  finishedAfter?: string;
  /** Datemath upper bound for filtering executions by finishedAt (applied to finishedAt). */
  finishedBefore?: string;
  sortField?: WorkflowExecutionSortField;
  sortOrder?: WorkflowExecutionSortOrder;
  page?: number;
  size?: number;
  /** Datemath lower bound for filtering executions by startedAt. */
  startedAfter?: string;
  /** Datemath upper bound for filtering executions by startedAt. */
  startedBefore?: string;
  /**
   * Opaque cursor from a prior response's `searchAfter` (JSON-encoded sort values).
   * Prefer over `page` for deep infinite scroll.
   */
  searchAfter?: string;
}

export interface GetWorkflowStepExecutionsParams {
  stepId?: string;
  includeInput?: boolean;
  includeOutput?: boolean;
  page?: number;
  size?: number;
  /** Datemath lower bound for filtering step executions by startedAt. */
  startedAfter?: string;
  /** Datemath upper bound for filtering step executions by startedAt. */
  startedBefore?: string;
}

export interface GetExecutionParams {
  includeInput?: boolean;
  includeOutput?: boolean;
  omitStepExecutions?: boolean;
}

export interface GetExecutionStepsParams {
  page?: number;
  size?: number;
}

export interface GetExecutionLogsParams {
  stepExecutionId?: string;
  size?: number;
  page?: number;
  sortField?: string;
  sortOrder?: 'asc' | 'desc';
}

export interface WorkflowExecutionLogEntry {
  id: string;
  timestamp: string;
  level?: 'trace' | 'debug' | 'info' | 'warn' | 'error';
  message: string;
  stepId?: string;
  stepName?: string;
  connectorType?: string;
  duration?: number;
  additionalData?: Record<string, unknown>;
}

export interface WorkflowExecutionLogsResponse {
  logs: WorkflowExecutionLogEntry[];
  total: number;
  size: number;
  page: number;
}

export interface ResumeExecutionParams {
  input: Record<string, unknown>;
  /** HITL step execution to claim. When omitted, the server looks up the waiting step. */
  stepExecutionId?: string;
}

export interface WorkflowsConfig {
  eventDrivenExecutionEnabled: boolean;
}

/** Workflows the caller can read, or `undefined` when no workflow is hidden from them. */
export interface ReadableWorkflowIdsResponse {
  workflowIds?: string[];
}

export interface SearchTriggerEventLogParams {
  kql?: string;
  from?: string;
  to?: string;
  page?: number;
  size?: number;
}

export interface SearchTriggerEventLogHit {
  id: string;
  source: WorkflowsEventsLogDocumentSource;
}

export interface SearchTriggerEventLogResult {
  hits: SearchTriggerEventLogHit[];
  total: number;
  page: number;
  size: number;
}

export interface LinkedRule {
  id: string;
  name: string;
  ruleTypeId: string;
}

export interface GetLinkedRulesResponse {
  total: number;
  /** Linked rules in the space that the user cannot read. */
  hiddenTotal: number;
  rules: LinkedRule[];
}

export interface RestoreWorkflowVersionParams {
  signal?: AbortSignal;
}

export interface RestoreWorkflowVersionResponseDto extends UpdatedWorkflowResponseDto {
  version: number;
}

export interface GetCatalogParams {
  solution?: string;
  category?: string;
  search?: string;
}

export interface GetCatalogResponse {
  templates: Template[];
}

export interface GetLibraryHealthResponse {
  sourceMode: 'http' | 'bundle';
  lastRefreshAt?: string;
  lastError?: { message: string; at: string };
  enabled: boolean;
}

export interface InstallTemplateResponse {
  workflowId: string;
}
