/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DetectionSignal } from '../../../common/detection_signal';
import type { JoinCandidate } from '../../../common/join_candidates';
import type { ActivityLog } from '../activity/activity_log';
import type { EvidenceReader } from './evidence_reader';
import type { EmptyEvidence, ErroredEvidence } from './evidence_types';

/** The signal the judge decides on: a reading as stored, with its query in `data.evidence_esql`. */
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
 * E1; `details.linked_feature_ids` stays for the judge's tools and for join scoring, which reads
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
   * in a new episode a member of that series is an earlier reading, so it stays unless its query
   * is already planned.
   */
  group_hash: DetectionSignal['group_hash'];
  title: string;
  /** The query that reproduces the member's reading; it becomes an evidence item's query. */
  evidence_esql: string;
  /** The source the member was read from; the judge tells a cross-source join from a same-name one by it. */
  source_id: string;
  entity: DetectionSignal['data']['entity'];
  strategy: string;
  unit: string;
  importance: number;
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

/**
 * An existing event the signal could join: join scoring's candidate with the event it names. The
 * judge needs `via` and `minutes_apart` to tell a cascade from a coincidence.
 */
export type CaseCandidate = Omit<JoinCandidate, 'event_id'> & { event: CaseEvent };

/** A candidate as the case shows it. */
export type CaseCandidateSummary = Omit<CaseCandidate, 'event'> & { event: CaseEventSummary };

/** What identifies an evidence item and where it came from. */
interface CaseEvidenceBase {
  /** `E1` is the signal's own evidence; `E2` to `En` are the members', in candidate and member order. */
  id: string;
  /** A member's own title; E1 has none, because it is the signal's `title`. */
  title?: string;
  /** The knowledge indicator the query comes from; left out when the signal or member has none. */
  ki_id?: string;
}

/**
 * A result that returned rows: a pointer, with no values. The judge reads the rows with a tool, by
 * the item's id, every column with a value included.
 */
export interface FoundRowsCaseEvidence {
  result: 'found';
}

/**
 * One evidence item, by status:
 * - `found`: the query returned rows. The case never holds their values: the item is a pointer,
 *   its `id` and `query`, and the judge reads the rows with a tool.
 * - `empty`: the query ran and returned nothing to read. No evidence, never a refutation.
 * - `error`: the query failed, timed out or was aborted. No evidence.
 * - `skipped`: the query was not read, for the run's query cap, or dropped for the case's size
 *   budget (and then it has no `query`; a cap skip dropped for size keeps its reason and loses its
 *   `query` too). Not evidence either way.
 */
export type CaseEvidence = CaseEvidenceBase &
  (
    | ({ query: string } & (FoundRowsCaseEvidence | EmptyEvidence | ErroredEvidence))
    | { query?: string; result: 'skipped'; reason: 'query_cap' }
    | { result: 'skipped'; reason: 'case_budget' }
  );

/** What the case left out, per kind; for the replay and the UI, not for the judge. */
export interface CaseOmitted {
  candidates: number;
  members: number;
  reasons: number;
}

/** The evidence items that were not read, by why, so a caller can defer a case whose E1 was skipped. */
export interface CaseSkippedEvidence {
  query_cap: number;
  case_budget: number;
}

/**
 * The size of the case's evidence against its budget. The rest of the case is bounded by its own
 * caps (counts and string lengths) and by the signal schema, not by this budget.
 */
export interface CaseBudget {
  max_evidence_chars: number;
  /** Characters of the serialized evidence items, E1 included. */
  evidence_chars: number;
  /** The evidence is still over `max_evidence_chars` after every member was dropped: E1 plus the stubs that remain are over it. */
  over_budget: boolean;
}

/** What the judge reads for one signal. */
export interface JudgeCase {
  kind: 'new_event' | 'join' | 'new_episode';
  signal: CaseSignalView;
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

/** How the case was built, for the replay and the UI; the judge does not read it. */
export interface CaseDiagnostics {
  omitted: CaseOmitted;
  skipped_evidence: CaseSkippedEvidence;
  budget: CaseBudget;
}

/** What `buildCase` returns: the case the judge reads, and how it was built. */
export interface BuiltCase {
  case: JudgeCase;
  diagnostics: CaseDiagnostics;
}

interface BuildCaseBaseParams {
  signal: CaseSignal;
  reader: EvidenceReader;
  /** The evidence size budget; a value that is not a positive integer is ignored. */
  maxEvidenceChars?: number;
  /** The run's activity log: a case built with evidence skipped for the query cap is recorded in it. */
  activity?: ActivityLog;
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
