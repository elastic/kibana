/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// The triager replay's contract. nightshift-evals' triager detector calls it to compare the triager
// with Discovery on the same detections.

import { detectionSchema } from '@kbn/significant-events-schema';
import { z, lazySchema } from '@kbn/zod/v4';
import type { EvidenceReaderStats } from '../server/lib/judge_case/evidence_reader';
import { detectionSignalSchema } from './detection_signal';
import type { IMPACT_ROLES, TriagerModelUsage, TriagerSeverity } from './detection_triager_answer';

/** The most signals one replay takes; each one can cost a model call. */
export const TRIAGE_REPLAY_MAX_SIGNALS = 200;

/**
 * The most signals a replay with a model takes. The route answers only at the end, and each
 * triager call can take up to its timeout, so a longer run would outlast the socket.
 */
export const TRIAGE_REPLAY_MAX_SIGNALS_WITH_CONNECTOR = 10;

/** Longest connector id the body takes. */
export const TRIAGE_REPLAY_MAX_CONNECTOR_ID_LENGTH = 256;

/** The signals of a replay body: stored-signal shape, in the order the replay processes them. */
export const triageReplaySignalsSchema = lazySchema(() =>
  z.array(detectionSignalSchema).max(TRIAGE_REPLAY_MAX_SIGNALS)
);

/**
 * The significant-events detections of a replay body, as stored in `.significant_events-detections`
 * (what Discovery reads), in the order the replay processes them. Without the fields derived at read
 * time.
 */
export const triageReplayDetectionsSchema = lazySchema(() =>
  z.array(detectionSchema.omit({ processed: true, skip: true })).max(TRIAGE_REPLAY_MAX_SIGNALS)
);

export type TriageReplayDetection = z.infer<typeof triageReplayDetectionsSchema>[number];

/** A detection of the body that became no signal, and why. */
export interface TriageReplayUnmapped {
  detection_id: string;
  rule_uuid: string;
  /**
   * `rule_not_found`: no rule-backed query of the detection's source has its rule id.
   * `no_change_point`: the change point names no bucket (`stationary`, `non_stationary`).
   * `query_not_countable`: the query is not filter-only, so its lines can't be read per bucket.
   * `invalid_signal`: the mapped signal failed the signal schema; `note` says how.
   */
  reason: 'rule_not_found' | 'no_change_point' | 'query_not_countable' | 'invalid_signal';
  note?: string;
}

/** A service or component an answer named in `impact.affected`. */
export interface TriageReplayAffected {
  name: string;
  kind: string;
  role: (typeof IMPACT_ROLES)[number];
  /** Whether the dependency map knows the name; absent when no answer looked it up. */
  in_topology?: boolean | null;
}

/** An event the replay holds, as it ends. */
export interface TriageReplayEvent {
  event_id: string;
  title: string;
  summary: string;
  severity: TriagerSeverity;
  /** The newest answer's confidence in the event, 0 to 1, when it gave one. */
  confidence?: number;
  /**
   * What the event's answers named in `impact.affected`, one entry per name. A name keeps the
   * strongest role any answer gave it (`origin`, then `affected`, then `unknown`), so the services
   * an event blames are its `origin` entries.
   */
  affected: TriageReplayAffected[];
  /**
   * The series (`group_hash`) of each member signal, in the order they joined, with the
   * significant-events detection it was mapped from when the body sent detections.
   */
  members: Array<{ group_hash: string; title: string; detection_id?: string }>;
  /** Why the signal that opened it was never scored: its case was `invalid`, `failed` or `case_failed`. */
  unscored?: string;
}

/** A signal whose case ended `invalid` or `failed`, or could not be built (`case_failed`): counted, never scored. */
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
  /**
   * The model usage of every runner call, summed, as Agent Builder reported it. All zeros with the
   * stub, and short of the real cost when a failed call ended before its usage was reported.
   */
  usage: TriagerModelUsage;
  gaps: TriageReplayGaps;
  /** The evidence reader's counts for the whole replay; its query cap is shared by every case. */
  reader: EvidenceReaderStats;
}

/** What `_judge_case_replay` answers when the body has a `triage` part. */
export interface TriageReplayResponse {
  /** Only for a body with `detections`: the ones that became no signal. */
  unmapped_detections?: TriageReplayUnmapped[];
  triage: TriageReplay;
}
