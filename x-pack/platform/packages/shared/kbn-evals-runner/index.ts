/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export { mapWithConcurrency, ConcurrencyAbortError } from './src/concurrency';
export type { MapWithConcurrencyOptions } from './src/concurrency';

export { buildScoreDocuments, composeScoreName } from './src/build_score_documents';
export type { BuildScoreDocumentsParams } from './src/build_score_documents';

export {
  DEFAULT_CONVERSATION_ID,
  getExampleConversations,
  getTranscriptTurns,
  MAX_EXAMPLE_TURNS,
  isTranscript,
  DEFAULT_EVALUATOR_SCOPE,
  DEFAULT_TURN_SCORE_COMBINE,
  resolveExpected,
  resolveScopeConfig,
  ranToCompletion,
  selectTurns,
  deriveScoreName,
  composeScopedScoreName,
  MAX_SCORE_NAME_LENGTH,
  combineTurnValues,
  limitTranscriptSize,
  MAX_TRANSCRIPT_BYTES,
  MAX_TURN_TRACE_IDS,
} from './src/multi_turn';
export type {
  LimitTranscriptResult,
  ResolvedScopeConfig,
  TurnValueCombine,
} from './src/multi_turn';

export type {
  RunnerExample,
  TaskResult,
  EvaluatorScore,
  EvaluatorResult,
  ScoreDocumentMetadata,
} from './src/types';
