/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DetectionSignal } from '../../../common/detection_signal';
import type { JoinCandidate } from '../../../common/join_candidates';
import type { BaselineComparisonResult } from '../../../common/baseline_comparison';

/** The signal the triager decides on: a reading as stored, with its query in `data.evidence_esql`. */
export type CaseSignal = DetectionSignal;

/** The signal's engine ids and internals, which the case leaves out. */
type DroppedSignalField =
  | 'group_hash'
  | 'type'
  | 'source'
  | 'space_id'
  | 'scheduled_timestamp'
  | '@timestamp'
  | 'severity'
  | 'alert'
  | 'routing'
  | 'reason';

/**
 * What a signal measured, as the case shows it: `data.value` and `data.unit`, and `details.value_is`
 * as `meaning` (what the value is, in the strategy's words).
 */
export interface CaseMeasure {
  /** Left out on a `no_data` signal, which has no value. */
  value?: number;
  unit: string;
  meaning?: string;
}

/** What the case keeps of the stored signal's `data`, at the root of the signal view. */
type KeptDataField = 'title' | 'description' | 'importance' | 'entity' | 'strategy';

/**
 * The signal as the case shows it: the claim, without the engine's `data` envelope. What is watched
 * (`title`, `description`, `importance`) and what it is about (`entity`) are at the root, with the
 * check's `status`, the `window` it is about, its value and unit as one `measure`, a `severity` only
 * when it has one, the `strategy` and its own `details`. The query is `evidence[0].query`, and the
 * engine's ids and internals are left out. An entity named by an id is
 * given the source's title (which `details.source_title` then no longer repeats). `details` is as
 * stored, whatever the strategy, except that `details.ki_id` is the `ki_id` of the evidence item
 * E1; `details.linked_feature_ids` stays for the triager's tools and for join scoring, which reads
 * it as the signal's nodes.
 */
export type CaseSignalView = Omit<CaseSignal, DroppedSignalField | 'data'> &
  Pick<CaseSignal['data'], KeptDataField> & {
    severity?: NonNullable<CaseSignal['severity']>;
    /** The span the signal is about, in ISO 8601: its bucket, `[from, to)`. */
    window: { from: string; to: string };
    measure: CaseMeasure;
    details: CaseSignal['data']['details'];
  };

/** One member (a signal) of an event, as the caller gives it. */
export interface CaseMember {
  /**
   * The member's series. In a join a member with the signal's own `group_hash` is not read again;
   * in a new episode a member of that series is an earlier reading, so it stays. A member whose
   * query is already planned is shown under that query's evidence id.
   */
  group_hash: DetectionSignal['group_hash'];
  title: string;
  /** The query that reproduces the member's reading; it becomes an evidence item's query. */
  evidence_esql: string;
  /** The source the member was read from; the triager tells a cross-source join from a same-name one by it. */
  source_id: string;
  entity: DetectionSignal['data']['entity'];
  strategy: string;
  unit: string;
  importance: number;
  /** Populate from the event working set when triage is wired into the engine. */
  measure?: CaseMeasure;
  /** The bucket from which this member's evidence was planned. */
  window?: CaseSignalView['window'];
  baseline?: BaselineComparisonResult;
  /** The knowledge indicator the member's reading came from; it becomes its evidence item's `ki_id`. */
  ki_id?: string;
}

/** An event as the caller gives it. */
export interface CaseEvent {
  id: string;
  title: string;
  summary: string;
  /** The lifecycle's word for the event's state; a plain string until the lifecycle defines them. */
  status: string;
  severity?: NonNullable<DetectionSignal['severity']>;
  /** The event's current explanation, written by an earlier answer: context, not evidence. */
  symptom_hypothesis?: string;
  members: CaseMember[];
}

/** A member as the case shows it: its query is in the evidence item `evidence_id` names. */
export type CaseMemberSummary = Omit<CaseMember, 'evidence_esql' | 'ki_id'> & {
  evidence_id: string;
};

/** An event as the case shows it: only the members whose evidence is read. */
export type CaseEventSummary = Omit<CaseEvent, 'members'> & {
  members: CaseMemberSummary[];
  /** Titles of the event's other members, whose evidence the case does not read. */
  unread_member_titles?: string[];
};

/** An unranked working-set offer has no join score or relation timing. */
type CaseCandidateRelation =
  | (Omit<JoinCandidate, 'event_id' | 'relation'> & {
      relation: JoinCandidate['relation'] | 'linked_signals';
    })
  | { relation: 'working_set'; reasons: string[] };

/**
 * An existing event the signal could join. A ranked candidate includes `via` and `minutes_apart`
 * to help the triager tell a cascade from a coincidence.
 */
export type CaseCandidate = CaseCandidateRelation & { event: CaseEvent };

/** A candidate as the case shows it. */
export type CaseCandidateSummary = CaseCandidateRelation & { event: CaseEventSummary };

/** Where an evidence item of a batch was first planned. */
export interface EvidenceLocation {
  detection_id: string;
  evidence_id: string;
}

/**
 * One evidence item: a query the triager can ground a claim in, planned and never run by the case. The
 * triager reads the data with `detection_summarize_logs` and `detection_sample_logs`, by the item's id.
 */
export interface CaseEvidence {
  /** `E1` is the signal's own evidence; `E2` to `En` are the members', in candidate and member order. */
  id: string;
  /** A member's own title; E1 has none, because it is the signal's `title`. */
  title?: string;
  /** The knowledge indicator the query comes from; left out when the signal or member has none. */
  ki_id?: string;
  query: string;
  /**
   * E1 of a signal that plans one, whether its evidence is lines or a count query: the same
   * query's matches per bucket from before the signal's window, read with the evidence. `split_at`
   * is the window's start, so the buckets before it are the level before the change.
   */
  series?: { query: string; split_at: string };
  /**
   * E1 of a signal that plans one: the same query's matches per hour over whole hours before the
   * change. It has no split: the hours end where the hour holding the change starts.
   */
  history?: { query: string; data_start_query: string };
  /**
   * Another case of the batch planned this query first, so reading it there is reading it here.
   * Set when the batch is planned; one case alone never has it.
   */
  same_as?: EvidenceLocation;
}

/** An evidence item as stored; one dropped for the size budget has no query. */
export type PlannedEvidence = Omit<CaseEvidence, 'query'> & { query?: string };

/** What the case left out, per kind; for the replay and the UI, not for the triager. */
export interface CaseOmitted {
  candidates: number;
  members: number;
  reasons: number;
}

/** What the triager reads for one signal. */
export interface TriagerCase {
  kind: 'new_event' | 'join' | 'new_episode';
  signal: CaseSignalView;
  /** The resolver's event assignment, which a grounded refutation can still prevent. */
  assigned_event?: { event_id: string; relationship: 'joined' | 'reopened' };
  /** Candidate events, for a `join` case; absent when there are none. */
  candidates?: CaseCandidateSummary[];
  /**
   * Ranked candidates the case does not show: those the join decision left out of the ask, plus
   * any the builder cut. Absent when none. Above 0, the list is not every related event, so
   * "none of these" does not mean "unrelated to everything".
   */
  omitted_candidates?: number;
  /** The closed event the signal would reopen, for a `new_episode` case. */
  closed_event?: CaseEventSummary;
  evidence: CaseEvidence[];
}

/** How the case was built, for the replay and the UI; the triager does not read it. */
export interface CaseDiagnostics {
  omitted: CaseOmitted;
}

/** What `buildCase` returns: the case the triager reads, and how it was built. */
export interface BuiltCase {
  case: TriagerCase;
  diagnostics: CaseDiagnostics;
}

interface BuildCaseBaseParams {
  signal: CaseSignal;
}

/** What `buildCase` takes, by the kind of case. */
export type BuildCaseParams =
  | (BuildCaseBaseParams & { kind: 'new_event' })
  | (BuildCaseBaseParams & {
      kind: 'join';
      candidates: CaseCandidate[];
      /** The join decision's `ask.omitted`: ranked candidates it left out before the case. */
      omittedCandidates?: number;
      /**
       * Keeps the members of the signal's own series. A batch builds a case from earlier detections
       * of the same rule, whose members share the signal's `group_hash` yet are not E1.
       */
      keepOwnSeries?: boolean;
    })
  | (BuildCaseBaseParams & { kind: 'new_episode'; event: CaseEvent });
