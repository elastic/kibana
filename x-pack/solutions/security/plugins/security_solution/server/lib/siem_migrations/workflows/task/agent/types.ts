/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { WorkflowsManagementApi } from '@kbn/workflows-management-plugin/server';
import type { MigrationTranslationResult } from '../../../../../../common/siem_migrations/constants';
import type { MigrationComments } from '../../../../../../common/siem_migrations/model/common.gen';
import type { ElasticWorkflow } from '../../../../../../common/siem_migrations/model/workflow_migration.gen';
import type { ChatModel } from '../../../common/task/util/actions_client_chat';
import type { WorkflowMigrationsDataClient } from '../../data/workflow_migrations_data_client';
import type { migrateWorkflowState } from './state';
import type { prepareOriginalWorkflowState } from './sub_graphs/prepare_original_workflow/state';

export type MigrateWorkflowState = typeof migrateWorkflowState.State;
export type GraphNode = (state: MigrateWorkflowState) => Promise<Partial<MigrateWorkflowState>>;

export type PrepareOriginalWorkflowState = typeof prepareOriginalWorkflowState.State;
export type PrepareOriginalWorkflowNode = (
  state: PrepareOriginalWorkflowState
) => Promise<Partial<PrepareOriginalWorkflowState>>;

export interface MigrateWorkflowGraphParams {
  model: ChatModel;
  workflowsApi: WorkflowsManagementApi;
  /** Reads this migration's stored original workflows to resolve Send to Story calls the export doesn't contain. */
  dataClient: WorkflowMigrationsDataClient;
  migrationId: string;
  request: KibanaRequest;
  spaceId: string;
  logger: Logger;
}

/** The generator's three text inputs: its state's `nlQuery`, `additionalContext` and `additionalInstructions`. */
export interface TranslationContext {
  nl_query: string;
  additional_context: string;
  additional_instructions: string;
}

/** A workflow this original workflow calls through Send to Story, found in the export or the migration. */
export interface SubWorkflowReference {
  /** Name of the calling Send to Story action. */
  action: string;
  /** Name of the called Tines story: the embedded `send_to_stories` name or the stored item title. */
  name: string;
  /** Stable id that the generated `workflow.execute` step must use. */
  workflow_id: string;
}

/** What the generator subgraph returned. */
export interface GeneratedWorkflow {
  yaml: string;
  /** Whether the YAML passed the workflows schema validation. */
  valid: boolean;
  /** Validation errors; empty when valid. */
  errors: string[];
}

export type FidelityVerdict = 'translated' | 'partial' | 'untranslatable';

/** Construct row of the curated fidelity-report-schema.md, plus `intent` (D4). */
export interface FidelityConstruct {
  action_guid: string | null;
  action_name: string;
  action_slug: string | null;
  construct: string;
  verdict: FidelityVerdict;
  target: string | null;
  intent: string;
  reason: string;
  remediation: string | null;
}

export interface FidelityReport {
  constructs: FidelityConstruct[];
  further_actions: string[];
}

export type WorkflowMigrationTaskInput = Pick<MigrateWorkflowState, 'id' | 'original_workflow'>;

export interface WorkflowMigrationTaskOutput {
  elastic_workflow: ElasticWorkflow;
  translation_result: MigrationTranslationResult;
  comments: MigrationComments;
}

export type MigrateWorkflowConfigSchema = Record<string, never>;
