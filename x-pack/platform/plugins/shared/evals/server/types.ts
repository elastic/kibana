/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CustomRequestHandlerContext, IRouter, KibanaRequest } from '@kbn/core/server';
import type { FeaturesPluginSetup } from '@kbn/features-plugin/server';
import type { EncryptedSavedObjectsPluginSetup } from '@kbn/encrypted-saved-objects-plugin/server';
import type { EncryptedSavedObjectsPluginStart } from '@kbn/encrypted-saved-objects-plugin/server';
import type { InferenceServerSetup, InferenceServerStart } from '@kbn/inference-plugin/server';
import type { WorkflowsExtensionsServerPluginSetup } from '@kbn/workflows-extensions/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type { SecurityPluginSetup, SecurityPluginStart } from '@kbn/security-plugin/server';
import type { EvalsMode } from './config';
import type { DatasetService } from './storage/datasets/dataset_service';
import type { EvaluatorDefinitionService } from './storage/evaluators/evaluator_definition_service';
import type { EvaluationScoreService } from './storage/scores/evaluation_score_service';
import type { TurnScoreService } from './storage/turn_scores/turn_score_service';
import type { TranscriptService } from './storage/transcripts/transcript_service';
import type {
  EvaluatorOrigin,
  EvaluatorRegistry,
  RegisteredEvaluatorDefinition,
} from './evaluators/types';
import type { EvaluateFn } from './evaluation/create_evaluate_contract';
import type { OnlineScoreService } from './storage/scores/online_score_service';
import type { EvalsTaskProvider } from './task_providers/types';

export interface EvalsPluginSetup {
  enabled: boolean;
  /** `full` when the evals product (routes, feature, app, steps) is loaded; see `xpack.evals.mode`. */
  mode: EvalsMode;
  registerTaskProvider: (provider: EvalsTaskProvider) => void;
  /**
   * Adds an evaluator the calling plugin owns. It resolves in every space as `built_in`, and
   * its name is reserved so user-defined evaluators can't shadow it. Prefix the name with the
   * owning plugin (for example `nightshift_`), because the registry can't tell plugins apart
   * and a user-defined evaluator stored under the same name can no longer be updated or
   * deleted. Call during setup; throws
   * for an invalid name or version, a name Kibana ships, a name and version already
   * registered, or a call after setup.
   */
  registerEvaluator: (definition: RegisteredEvaluatorDefinition) => void;
}

export interface EvaluatorSummary {
  name: string;
  version: string;
  kind: 'llm' | 'code';
  origin: EvaluatorOrigin;
  description: string;
  needsJudgeConnector: boolean;
}

export interface ModelConnectorSummary {
  id: string;
  name: string;
  type: string;
}

export interface EvalsPluginStart {
  datasetService?: DatasetService;
  evaluationScoreService?: EvaluationScoreService;
  /** Scoped by space, because which evaluators exist depends on it. */
  listEvaluators?: (options: { spaceId: string }) => Promise<EvaluatorSummary[]>;

  listModelConnectors?: (request: KibanaRequest) => Promise<ModelConnectorSummary[]>;
  onlineScoreService?: OnlineScoreService;
  /**
   * Grades a subject in-process with the same evaluator execution as `_evaluate`. Throws
   * `EvaluationExecutionError` when the input, the trace, or the caller's privileges to read
   * it rule out evaluating; failures of individual evaluators are returned as `error`
   * results instead.
   */
  evaluate?: EvaluateFn;
}

export type EvalsWorkflowsManagementSetup = Pick<WorkflowsServerPluginSetup, 'management'>;

export interface EvalsSetupDependencies {
  features: FeaturesPluginSetup;
  encryptedSavedObjects: EncryptedSavedObjectsPluginSetup;
  inference: InferenceServerSetup;
  workflowsExtensions?: WorkflowsExtensionsServerPluginSetup;
  workflowsManagement?: EvalsWorkflowsManagementSetup;
  security?: SecurityPluginSetup;
}

export interface EvalsStartDependencies {
  encryptedSavedObjects: EncryptedSavedObjectsPluginStart;
  inference: InferenceServerStart;
  spaces?: SpacesPluginStart;
  security?: SecurityPluginStart;
  workflowsManagement?: EvalsWorkflowsManagementSetup;
}

export interface EvalsRouteHandlerContext {
  datasetService: DatasetService;
  evaluationScoreService: EvaluationScoreService;
  onlineScoreService: OnlineScoreService;
  turnScoreService: TurnScoreService;
  transcriptService: TranscriptService;
  evaluatorDefinitionService: EvaluatorDefinitionService;
  evaluatorRegistry: EvaluatorRegistry;
}

export type EvalsRequestHandlerContext = CustomRequestHandlerContext<{
  evals: EvalsRouteHandlerContext;
}>;

export type EvalsRouter = IRouter<EvalsRequestHandlerContext>;
