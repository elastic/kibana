/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export {
  DEFAULT_CONVERSATION_ID,
  getExampleConversations,
  getTranscriptTurns,
  MAX_EXAMPLE_TURNS,
  isTranscript,
} from './transcript';
export {
  DEFAULT_EVALUATOR_SCOPE,
  DEFAULT_TURN_SCORE_COMBINE,
  resolveExpected,
  resolveScopeConfig,
  ranToCompletion,
  selectTurns,
} from './scope';
export type { ResolvedScopeConfig } from './scope';
export { deriveScoreName, composeScopedScoreName, MAX_SCORE_NAME_LENGTH } from './naming';
export {
  limitTranscriptSize,
  MAX_TRANSCRIPT_BYTES,
  MAX_TURN_TRACE_IDS,
} from './limit_transcript_size';
export type { LimitTranscriptResult } from './limit_transcript_size';
export { combineTurnValues } from './combine';
export type { TurnValueCombine } from './combine';
