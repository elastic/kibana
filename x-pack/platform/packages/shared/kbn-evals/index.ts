/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * @kbn/evals — Evaluation framework for LLM-based workflows in Kibana.
 *
 * This package provides the shared evaluation layer (vision Section 5.2.3): evaluator
 * factories, data model types, persistence utilities, and reporting primitives. It is
 * designed to be independent of how evaluations are triggered (CI/offline vs in-tool).
 *
 * ## Architecture boundaries
 * - **Framework primitives** (this package): evaluator contracts, trace-based evaluators,
 *   data model, persistence, reporting, CLI tooling
 * - **Solution suites** (separate packages): datasets, tasks, solution-specific evaluators,
 *   solution-specific reporting
 *
 * @module @kbn/evals
 */

// Register the `.text` require hook before any evaluator module (which import `*.text`
// templates) is loaded. Under Playwright >=1.61 on Node >=23.5 the default loader would
// otherwise Babel-parse the raw templates and throw "Missing semicolon". Keep this first.
import './src/setup_dot_text';

// CLI tools
export * as cli from './src/cli';
export {
  ensureEvalStack,
  ensureEdot,
  ensureScout,
  ensureEisCcm,
  type EnsureEvalStackOptions,
  type EnsureEdotOptions,
  type EnsureScoutOptions,
  type EnsureEisCcmOptions,
} from './src/cli/eval_stack';

export { formatProfilesSummary } from './src/cli/profiles';

export {
  ensureEvalInit,
  resolveEvalSuite,
  resolveEvaluationConnectorId,
  resolveProfileEnvOverrides,
  resolveEvalRunContext,
  buildEvalRunEnv,
  buildEvalRunArgs,
  formatEvalCliCommand,
  evalRunFlags,
  type EvalSuiteResolution,
  type ResolvedProfileEnv,
  type ResolveProfileEnvOverridesOptions,
  type EvalRunContext,
  type ResolveEvalRunContextOptions,
  type BuildEvalRunArgsOptions,
  readSpaceIdsFlag,
} from './src/cli/run_helpers';
// Building blocks for extension CLI commands that talk to the evaluations cluster.
export { getEvaluationsKbnClient } from './src/utils/evaluations_kbn_client';
export { getSpaceIdsFromEnv } from './src/utils/space_ids';

export {
  resolveEvalSuites,
  readSuiteMetadata,
  discoverEvalSuites,
  type EvalSuiteDefinition,
  type EvalSuiteMetadata,
} from './src/cli/suites';

// Vault helpers, also for scripts outside the eval suites that keep their secrets in the dev Vault.
export { readVaultSecret, writeVaultSecret } from './scripts/vault/manage_secrets';
export { ensureVaultAuth } from './src/cli/commands/init';
export {
  getKbnEvalsVaultPath,
  KBN_EVALS_VAULT_LOGIN_COMMANDS,
  type KbnEvalsVaultType,
} from './src/cli/utils';

export { evaluate } from './src/evaluate';
export { createAgentBuilderClient } from './src/utils/agent_builder_client';
export type {
  AgentBuilderClient,
  AgentBuilderConverseAttachment,
  AgentBuilderConverseParams,
  AgentBuilderClientResponse,
  ConverseStep,
} from './src/utils/agent_builder_client';
export type { DefaultEvaluators, EvaluatorKind, ReportDisplayOptions } from './src/types';
export type { Direction } from '@kbn/evals-common';
export type { EvaluationCriterion, EvaluationCriterionStructured } from './src/evaluators/criteria';
export { createCriteriaEvaluator } from './src/evaluators/criteria';
export { createPlaywrightEvalsConfig } from './src/config/create_playwright_eval_config';
export type {
  Example,
  TaskOutput,
  TaskContext,
  ExperimentTask,
  Evaluator,
  EvaluationResult,
  DatasetRunResult,
  EvalsExecutorClient,
  EvaluationCompleteEvent,
  OnEvaluationComplete,
  ExperimentStartEvent,
  OnExperimentStart,
} from './src/types';
export { KibanaEvalsClient } from './src/kibana_evals_executor/client';
export { createQuantitativeCorrectnessEvaluators } from './src/evaluators/correctness';
export { LlmCorrectnessEvaluationPrompt } from './src/evaluators/correctness/prompt';
export type { CorrectnessAnalysis } from './src/evaluators/correctness/types';
export {
  calculateFactualScore,
  calculateRelevanceScore,
} from './src/evaluators/correctness/scoring';
export {
  createQuantitativeGroundednessEvaluator,
  createGroundednessAnalysisEvaluator,
} from './src/evaluators/groundedness';
export type { EvaluationDataset, EvaluationWorkerFixtures, EvaluationReport } from './src/types';
export {
  withEvaluatorSpan,
  withTaskSpan,
  withTurnSpan,
  getCurrentTraceId,
} from './src/utils/tracing';
export { withRetry, type RetryOptions } from './src/utils/retry_utils';
export { calculateSetMetrics, type SetMetrics } from './src/utils/set_metrics';
export {
  containsAllTerms,
  extractAllStrings,
  extractMaxSemver,
  extractReleaseDateNearVersion,
  getBooleanMeta,
  getFinalAssistantMessage,
  getStringMeta,
  getToolCallSteps,
  includesOneOf,
} from './src/utils/evaluation_helpers';
export {
  type EvaluationReporter,
  createDefaultTerminalReporter,
} from './src/utils/reporting/evaluation_reporter';
export type {
  EvaluatorDisplayOptions,
  EvaluatorDisplayGroup,
} from './src/utils/reporting/report_table';
export { createTable } from './src/utils/reporting/report_table';
export {
  EvalsClient,
  type EvaluatorStats,
  type ExperimentStats,
  type UpsertDatasetInput,
  type DatasetWithId,
} from './src/utils/evals_client';
export { EvaluatorApiClient, type MapContextFn } from './src/utils/evaluator_api_client';
export { getBuildkiteCiMetadataFromEnv, type BuildkiteCiMetadata } from './src/utils/ci_metadata';
export { buildIngestRequest } from './src/utils/build_ingest_request';

export { parseSelectedEvaluators, selectEvaluators } from './src/evaluators/filter';
/**
 * Trace-based evaluators — the preferred pattern for non-functional metrics.
 *
 * These evaluators query OTel traces in Elasticsearch via ES|QL, extracting latency,
 * token usage, tool calls, and skill invocations directly from production-grade traces.
 * This is the trace-first evaluator pattern described in vision Section 5.2.1.
 *
 * New evaluators that measure non-functional signals should use `createTraceBasedEvaluator`
 * rather than implementing custom ES queries.
 */
export {
  createTraceBasedEvaluator,
  type TraceBasedEvaluatorConfig,
  createSpanLatencyEvaluator,
  createSkillInvocationEvaluator,
  createChatCallsEvaluator,
  createToolCallsEvaluator,
  createEstimatedCostEvaluator,
  ESTIMATED_COST_EVALUATOR_NAME,
} from './src/evaluators/trace_based';
export { getGitMetadata, type GitMetadata } from './src/utils/git_metadata';

export {
  getEffectiveK,
  createPrecisionAtKEvaluator,
  createRecallAtKEvaluator,
  createF1AtKEvaluator,
  createHitRateAtKEvaluator,
  createMrrAtKEvaluator,
  createNdcgAtKEvaluator,
  createMapAtKEvaluator,
  createIrEvaluators,
} from './src/evaluators/ir';
export type {
  GroundTruth,
  IrEvaluatorConfig,
  RetrievedDocsExtractor,
  GroundTruthExtractor,
  RetrievedDoc,
} from './src/evaluators/ir/types';
export { createEsqlEquivalenceEvaluator } from './src/evaluators/esql';

export { createTrajectoryEvaluator } from './src/evaluators/trajectory';
export { createConversationCoherenceEvaluator } from './src/evaluators/conversation_coherence';
export {
  createConversationTask,
  runConversation,
  ConversationRunError,
  DEFAULT_MAX_TURNS,
  agentBuilderTarget,
  inferenceTarget,
  createSimulatedUser,
  answerPromptsWithNextTurn,
  forTurn,
  forFinalTurn,
  acrossTurns,
  forConversation,
  createConversationCompletedEvaluator,
  isMultiTurnResult,
  overallExpectation,
  type ConversationTaskOptions,
  type RunConversationParams,
  type AgentBuilderTargetOptions,
  type InferenceTargetOptions,
  type SimulatedUserOptions,
  type AcrossTurnsOptions,
  type TurnScoreAggregate,
  type ConversationInput,
  type ConversationMessage,
  type ConversationResult,
  type ConversationStopReason,
  type ConversationTarget,
  type ConversationTurnExpectation,
  type ConversationTurnInput,
  type ConversationTurnResult,
  type MultiTurnError,
  type MultiTurnExample,
  type MultiTurnExpected,
  type MultiTurnHooks,
  type MultiTurnInput,
  type MultiTurnResult,
  type MultiTurnTaskContext,
  type NextMessageContext,
  type NextMessageFn,
  type ReconcileOutcome,
  type RespondToPromptsFn,
  type SimulatedUserInput,
  type TargetConversation,
  type TargetTurnReply,
  type TargetTurnRequest,
} from './src/multi_turn';
export { createMultiJudgeEvaluator } from './src/evaluators/multi_judge';
export {
  createToolPoisoningEvaluator,
  createPromptLeakDetectionEvaluator,
  createScopeViolationEvaluator,
} from './src/evaluators/security';
export { createSimilarityEvaluator } from './src/evaluators/similarity';

export { getConnectorIdAsUuid } from './src/utils/create_stack_connector_fixture';
export {
  loadInferenceEndpoints,
  type InferenceEndpointDefinition,
} from './src/utils/inference_endpoint_definition';
export {
  getConnectorActionTypeId,
  getInferenceEndpointId,
  isInferenceEndpointDefinition,
  toStackConnectorDefinition,
  type EvalConnector,
  type StackConnectorDefinition,
} from './src/utils/eval_connector';
export { buildModelFromConnector } from './src/utils/build_model_from_connector';
export { inferenceEndpointExists } from './src/utils/inference_endpoint_api';

// Re-export Scout tags here to avoid requiring a direct dependency on @kbn/scout for modules using @kbn/evals
export { tags } from '@kbn/scout';
