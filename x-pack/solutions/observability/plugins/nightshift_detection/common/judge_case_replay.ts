/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvidenceReaderStats } from '../server/lib/judge_case/evidence_reader';
import type { CaseDiagnostics, JudgeCase } from '../server/lib/judge_case/judge_case_types';
import { DETECTION_ENGINE_API_PATH } from './constants';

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

/** What names a replayed signal, so it can be found again in Discover. */
interface JudgeCaseReplaySignalRef {
  group_hash: string;
  bucket_start: number;
  '@timestamp'?: string;
  title: string;
  /** Minutes from the signal's schedule time to the replay; left out when no timestamp parses. */
  age_minutes?: number;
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
         * values: the judge reads them with a tool, so they are not in the case or this size. An
         * item that is not a series lists its columns and row count. A series item holds flat series
         * fields (`from`, `to`, the `nonzero_row_ranges` with each one's peak, and the newest row's
         * value) over the rows read, which describe the rows read between `from` and `to`, not the
         * incident.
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
