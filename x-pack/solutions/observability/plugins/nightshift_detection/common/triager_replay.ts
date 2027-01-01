/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BaselineComparison } from './baseline_comparison';
import type { SignalTriage } from './signal_triage';
import type { ActivityJudge, ActivityRecord } from './activity';
import { DETECTION_ENGINE_API_PATH } from './constants';
import type { FallbackReason, TriagerMode, TriagerResult } from './detection_triage';

/** Path of `POST /internal/nightshift/detection/_triager_replay`. */
export const TRIAGER_REPLAY_PATH = `${DETECTION_ENGINE_API_PATH}/_triager_replay`;

/** Measurements from the raw tool calls in a reported round. */
export interface TriagerToolUsage {
  attempts: number;
  refusals: number;
  failures: number;
  /** Total serialized tool result data in characters. */
  resultChars: number;
  historyAttempts: number;
  /** Distinct non-attachment tool groups, when every call has a group ID. */
  explorationRounds?: number;
  repeatedReads: number;
  possibleRetries: number;
}

export type GroundingFailure = 'plan_mismatch' | 'unavailable';

export type TriagerActivityContext =
  | { caseId: string; reason?: FallbackReason }
  | {
      batch: {
        caseIds: string[];
        status: 'completed' | 'timeout' | 'error';
        groundingFailure?: GroundingFailure;
        elapsedMs: number;
        modelCalls?: number;
        lastCallInputTokens?: number;
        tools?: TriagerToolUsage;
      };
    };

type TriagerReplayActivity = Omit<ActivityRecord, 'judge'> & {
  judge?: Omit<ActivityJudge, 'answer'>;
} & (TriagerActivityContext | { caseId?: never; batch?: never });

/** What `_triager_replay` made of the newest stored signals of the space. */
export interface TriagerReplayResponse {
  mode: TriagerMode;
  signals: { read: number; mapped: number };
  /** Signals whose case could not be built. */
  failures: Array<{ caseId: string; reason: string }>;
  /** Older candidates of a series whose latest is planned; they are not triaged. */
  superseded: string[];
  /** Judge batches attempted, each of which can make multiple model calls. */
  calls: number;
  /** One result per planned candidate, in batch order. */
  results: TriagerResult[];
  /** The replay timeline. Full answers are in `results`. */
  activity: TriagerReplayActivity[];
}

/** Completed outcomes and simulated events from a sequential replay that writes no signals or events. */
export interface SequentialTriageReplayResponse {
  mode: TriagerMode;
  calls: number;
  stopped?: 'deadline';
  signals: Array<{
    caseId: string;
    title: string;
    bucketStart: number;
    comparison?: BaselineComparison;
    decision:
      | 'complete'
      | 'skip'
      | 'join'
      | 'new_event'
      | 'new_episode'
      | 'dismissal_pending'
      | 'error';
    error?: 'baseline_read_failed';
    triage?: SignalTriage;
    skipReason?: string;
    judgeResult?: TriagerResult;
  }>;
  events: Array<{ id: string; title: string; members: string[] }>;
  activity: TriagerReplayActivity[];
}
