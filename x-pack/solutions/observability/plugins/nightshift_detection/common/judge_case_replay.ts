/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvidenceReaderStats } from '../server/lib/judge_case/evidence_reader';
import type { CaseDiagnostics, JudgeCase } from '../server/lib/judge_case/judge_case_types';
import type { BaselineComparison, BaselineComparisonResult } from './baseline_comparison';
import { DETECTION_ENGINE_API_PATH } from './constants';
import type { IdentityResult } from './identity';
import type { DependencyGraph } from './dependency_map';
import type { JoinCandidate, JoinRelation, JoinTopology } from './join_candidates';
import type { JoinDecision, JoinDecisionSettings } from './join_decision';

/** Path of `POST /internal/nightshift/detection/_judge_case_replay`. */
export const JUDGE_CASE_REPLAY_PATH = `${DETECTION_ENGINE_API_PATH}/_judge_case_replay`;

/** Evidence items of a case, counted by status. */
export interface EvidenceStatusCounts {
  found: number;
  empty: number;
  error: number;
  skipped: number;
}

/** TEMPORARY (#2080): the signal's series and its identity outcome with no event holding it. */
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

/** What join scoring made of one other signal standing in as an open event. */
export type JoinReplayOutcome =
  | {
      kind: 'candidate';
      relation: JoinRelation;
      via: string;
      minutes_apart: number;
      reason: string;
    }
  | {
      kind: 'outside_window';
      relation: JoinRelation;
      via: string;
      minutes_apart: number;
      window_minutes: number;
    }
  /** Related and inside its window, but the node they share is one more services depend on than the cap allows. */
  | {
      kind: 'over_fan_in';
      relation: JoinRelation;
      via: string;
      minutes_apart: number;
      max_fan_in: number;
    }
  /** The stand-in is newer than the signal, which was processed before it existed. */
  | { kind: 'newer' }
  | { kind: 'other_source' }
  | { kind: 'no_relation' };

/** TEMPORARY (#2080): another breached signal of the replay, read as a one-member open event. */
export interface JoinReplayStandIn {
  /** The stand-in's series; two signals can share a title, and this tells them apart. */
  group_hash: string;
  title: string;
  strategy: string;
  entity: { type: string; name: string };
  source_id: string;
  comparison?: BaselineComparison;
  outcome: JoinReplayOutcome;
}

/**
 * TEMPORARY (#2080): what join scoring lists for a signal. No engine events exist yet, so each other
 * breached signal of the replay stands in as an open event of one member. Candidates come first,
 * best first; the others follow with why they are not candidates.
 */
export type JoinReplay =
  | { skipped: string }
  | {
      topology: JoinTopology;
      /** The scored candidates, best first, so an eval can run `decideJoin` with other settings. */
      candidates?: JoinCandidate[];
      /** What `decideJoin` makes of `candidates` with `debug_decision_settings`. */
      debug_decision?: JoinDecision;
      /** The settings behind `debug_decision`, so a stored replay says what decided it. */
      debug_decision_settings?: JoinDecisionSettings;
      stand_ins: JoinReplayStandIn[];
    };

/** What names a replayed signal, so it can be found again in Discover. */
interface JudgeCaseReplaySignalRef {
  /** TEMPORARY (debugging view until #2080): the open events the signal could join. */
  joins?: JoinReplay;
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
  /** TEMPORARY (debugging view until #2080): the dependency graph of a `service` signal's service. */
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
