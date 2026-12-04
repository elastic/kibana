/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvidenceReaderStats } from '../server/lib/judge_case/evidence_reader';
import type { CaseDiagnostics, JudgeCase } from '../server/lib/judge_case/judge_case_types';
import type { BaselineComparisonResult } from './baseline_comparison';
import { DETECTION_ENGINE_API_PATH } from './constants';
import type { IdentityResult } from './identity';
import type { DependencyGraph } from './dependency_map';

/** Path of `POST /internal/nightshift/detection/_judge_case_replay`. */
export const JUDGE_CASE_REPLAY_PATH = `${DETECTION_ENGINE_API_PATH}/_judge_case_replay`;

/** Most signals one replay takes. */
export const JUDGE_CASE_REPLAY_MAX_LIMIT = 8;

/** Signals a replay takes when the body leaves `limit` out. */
export const JUDGE_CASE_REPLAY_DEFAULT_LIMIT = 5;

/** Body of the replay route; the body and `limit` are optional. */
export interface JudgeCaseReplayBody {
  limit?: number;
}

/** Evidence items of a case, counted by status. */
export interface EvidenceStatusCounts {
  found: number;
  empty: number;
  error: number;
  skipped: number;
}

/**
 * The signal's identity fields and what `resolveIdentity` returns for it when no event holds its
 * series, which is the state of every replayed signal until the events working set exists (#2080).
 * Temporary.
 */
export interface IdentityReplay {
  series: {
    group_hash: string;
    strategy: string;
    source_id?: string;
    fingerprint: string;
    status: string;
    role: string;
    value?: number;
  };
  result: IdentityResult;
}

/** What names a replayed signal, so it can be found again in Discover. */
interface JudgeCaseReplaySignalRef {
  /** The signal's series and its identity outcome; temporary, for the inspector. */
  identity?: IdentityReplay;
  group_hash: string;
  bucket_start: number;
  '@timestamp'?: string;
  title: string;
  /** Minutes from the signal's schedule time to the replay; left out when no timestamp parses. */
  age_minutes?: number;
  /** TEMPORARY (debugging view until #2080): the signal compared with its own recent history. */
  baseline?: BaselineComparisonResult;
  /**
   * TEMPORARY (debugging view until #2080): the signal's service as the root of its dependency
   * graph, with what it depends on and what depends on it. Only a signal about a `service` entity
   * in a source has one.
   */
  dependencies?: DependencyGraph;
}

/** One replayed signal: its case with the case's counts and size, or why the case could not be built. */
export type JudgeCaseReplayEntry = JudgeCaseReplaySignalRef &
  (
    | {
        case: JudgeCase;
        /** How the case was built; for this replay and the UI, not part of what the judge reads. */
        diagnostics: CaseDiagnostics;
        evidence_status: EvidenceStatusCounts;
        /**
         * Characters of the case serialized as JSON, without the diagnostics. No item holds row
         * values: the judge reads them with a tool, so they are not in the case or this size. A
         * found item is a pointer, its `id` and `query`.
         */
        size_chars: number;
      }
    | { error: string }
  );

/** The replay's answer. */
export interface JudgeCaseReplayResponse {
  cases: JudgeCaseReplayEntry[];
  /** The request's one evidence reader, after all the cases. */
  reader: EvidenceReaderStats;
}
