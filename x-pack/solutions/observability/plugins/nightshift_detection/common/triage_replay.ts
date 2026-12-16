/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// TEMPORARY (#2080): the triager replay goes away with the engine's own events working set.

import { z, lazySchema } from '@kbn/zod/v4';
import type { EvidenceReaderStats } from '../server/lib/judge_case/evidence_reader';
import { detectionSignalSchema } from './detection_signal';
import type { TriagerSeverity } from './detection_triager_answer';

/** The most signals one replay takes; each one can cost a model call. */
export const TRIAGE_REPLAY_MAX_SIGNALS = 200;

/** Longest connector id the body takes. */
export const TRIAGE_REPLAY_MAX_CONNECTOR_ID_LENGTH = 256;

/** The signals of a replay body: stored-signal shape, in the order the replay processes them. */
export const triageReplaySignalsSchema = lazySchema(() =>
  z.array(detectionSignalSchema).max(TRIAGE_REPLAY_MAX_SIGNALS)
);

/**
 * The optional `triage` part of the `_judge_case_replay` body. Without `connector_id` a stub
 * answers every case at the severity floor, so the path runs without a model.
 */
export interface TriageReplayRequest {
  connector_id?: string;
  /**
   * Let an accepted candidate join with no triager call (#2075). Off by default, as in the engine's
   * settings, so the triager is asked about every candidate.
   */
  deterministic_accept?: boolean;
  signals: unknown[];
}

/** An event the replay holds, as it ends. */
export interface TriageReplayEvent {
  event_id: string;
  title: string;
  summary: string;
  severity: TriagerSeverity;
  /** The series (`group_hash`) of each member signal, in the order they joined. */
  members: Array<{ group_hash: string; title: string }>;
  /** Why the signal that opened it was never scored: its case was `invalid`, `failed` or `case_failed`. */
  unscored?: string;
}

/** A signal whose case ended `invalid` or `failed`: counted, never scored. */
export interface TriageReplayUnscored {
  group_hash: string;
  title: string;
  status: 'invalid' | 'failed' | 'case_failed';
  reason: string;
}

/** One runner call: what the case offered and what came back, so a replay can be read case by case. */
export interface TriageReplayDecision {
  group_hash: string;
  title: string;
  kind: 'new_event' | 'join';
  /** The candidates the case showed, in case order. */
  candidates: Array<{ event_id: string; relation: string; via: string }>;
  status: 'answered' | 'refuted' | 'invalid' | 'failed';
  join_event_id?: string;
  join_reason?: string;
  severity?: TriagerSeverity;
  severity_reason?: string;
  verdicts?: Array<{ evidence_id: string; verdict: string; note: string }>;
  /** Why an `invalid` or `failed` case was not scored. */
  reason?: string;
}

export interface TriageReplayCounts {
  /** Signals in the body. */
  signals: number;
  /** Not breached (`recovered`, `no_data`): they join nothing in a replay. */
  skipped: number;
  /** A series an event already held: its member was updated, no case was built. */
  continued: number;
  /** Cases the runner was called for; with the stub these are not model calls (see `TriageReplay.runner`). */
  runner_calls: number;
  /** Joined an event by the triager's answer. */
  joined: number;
  /** Joined an event by an accepted candidate, with no runner call (`deterministic_accept`). */
  joined_deterministically: number;
  /** The triager refuted the signal's own evidence: no event, no join. */
  refuted: number;
  unscored: number;
  /** Events at the end of the replay. */
  events: number;
}

/**
 * Where the dependency map did not explain what the replay did, in #2073's terms. Reported, not
 * acted on: feeding it back to the engine or the KI store belongs to the new detection architecture.
 */
export interface TriageReplayGaps {
  /** A join whose candidate relation was `same_source`: no topology edge linked the two. */
  joined_without_topology: Array<{
    group_hash: string;
    title: string;
    event_id: string;
    via: string;
  }>;
  /** A signal that names a node and the topology has no such node (`in_topology: false`). */
  not_in_topology: Array<{ group_hash: string; title: string; source_id: string }>;
}

/** What answered the cases: the model on a connector, or the stub that asks none. */
export type TriageReplayRunner = 'triager' | 'stub';

export interface TriageReplay {
  /** `stub` means no model ran: every event is the signal's own text at the severity floor. */
  runner: TriageReplayRunner;
  events: TriageReplayEvent[];
  unscored: TriageReplayUnscored[];
  /** One entry per runner call, in replay order. */
  decisions: TriageReplayDecision[];
  counts: TriageReplayCounts;
  gaps: TriageReplayGaps;
  /** The evidence reader's counts for the whole replay; its query cap is shared by every case. */
  reader: EvidenceReaderStats;
}

/** What `_judge_case_replay` answers when the body has a `triage` part. */
export interface TriageReplayResponse {
  triage: TriageReplay;
}
