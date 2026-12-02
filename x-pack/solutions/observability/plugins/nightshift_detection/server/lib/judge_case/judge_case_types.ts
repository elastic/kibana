/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DetectionSignal } from '../../../common/detection_signal';
import type { EvidenceReader } from './evidence_reader';
import type {
  EmptyEvidence,
  ErroredEvidence,
  FoundComputedBase,
  SeriesFields,
  SeriesSkipReason,
} from './evidence_types';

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
  | 'severity';
type DroppedDataField =
  | 'value'
  | 'unit'
  | 'fingerprint'
  | 'rule_id'
  | 'source_id'
  | 'strategy_version'
  | 'evidence_esql'
  | 'role'
  | 'compare_with_normal'
  | 'quiet_period_minutes'
  | 'bucket_start'
  | 'bucket_end';

/**
 * What a signal measured, as the case shows it: `data.value` and `data.unit`, and `details.value_is`
 * as `is` (how the value relates to the strategy's threshold or normal level, in the strategy's words).
 */
export interface CaseMeasure {
  /** Left out on a `no_data` signal, which has no value. */
  value?: number;
  unit: string;
  is?: string;
}

/**
 * The signal as the case shows it: the stored signal without the engine's ids and internals (its
 * query is `evidence[0].query`) and its `@timestamp`, its bucket as one ISO `as_of`, its value and
 * unit as one `measure`, a `severity` only when it has one, and an entity named by an id given the
 * source's title (which `details.source_title` then no longer repeats). Everything else in `data`
 * and `details` is as stored, whatever the strategy; `details.ki_id` and
 * `details.linked_feature_ids` stay for the judge's tools.
 */
export type CaseSignalView = Omit<CaseSignal, DroppedSignalField | 'data'> & {
  severity?: NonNullable<CaseSignal['severity']>;
  /** The end of the bucket the signal is about, in ISO 8601. */
  as_of: string;
  measure: CaseMeasure;
  data: Omit<CaseSignal['data'], DroppedDataField>;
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
  entity: DetectionSignal['data']['entity'];
  strategy: string;
  unit: string;
  importance: number;
}

/** An event as the caller gives it. */
export interface CaseEvent {
  id: string;
  title: string;
  summary: string;
  /** The lifecycle's word for the event's state; a plain string until the lifecycle defines them. */
  status: string;
  severity?: NonNullable<DetectionSignal['severity']>;
  members: CaseMember[];
}

/** A member as the case shows it: its query is in the evidence item `evidence_id` names. */
export type CaseMemberSummary = Omit<CaseMember, 'evidence_esql'> & {
  evidence_id: string;
};

/** An event as the case shows it: only the members whose evidence is read. */
export type CaseEventSummary = Omit<CaseEvent, 'members'> & {
  members: CaseMemberSummary[];
};

/** An existing event the signal could join, with the reasons for it. */
export interface CaseCandidate {
  event: CaseEvent;
  /** How the signal relates to the event; a plain string until join scoring (#2074) defines them. */
  relation: string;
  score: number;
  reasons: string[];
}

/** A candidate as the case shows it. */
export interface CaseCandidateSummary {
  event: CaseEventSummary;
  relation: string;
  score: number;
  reasons: string[];
}

/** What identifies an evidence item and where it came from. */
interface CaseEvidenceBase {
  /** `E1` is the signal's own evidence; `E2` to `En` are the members', in candidate and member order. */
  id: string;
  /** Set on a member's evidence when the case is a new episode: it is from the closed episode. */
  earlier_episode?: boolean;
  /** A member's own title; E1 has none, because it is the signal's `data.title`. */
  title?: string;
}

/**
 * A `documents` result as the case lists it: how many rows the reader holds and their columns,
 * never their values. The judge reads the rows with a tool, by the item's id, and gets the first
 * `row_count` rows the query returned.
 */
export interface FoundDocumentsCaseEvidence {
  result: 'found';
  kind: 'documents';
  row_count: number;
  rows_truncated: boolean;
  /** The sorted names of the columns with a value in those rows. */
  columns: string[];
}

/**
 * A `computed` result that is a series, as the case shows it: `rows_read` and the flat series
 * fields over all the rows read, which describe those rows, not the incident's onset. It has no
 * rows, count or columns (the query names the columns), and no `rows_truncated`: a series is never
 * over the cap. The reader still holds the first rows, for a tool.
 */
export type FoundSeriesCaseEvidence = SeriesFields & {
  result: 'found';
  kind: 'computed';
  rows_read: number;
};

/**
 * A `computed` result that is not a series (`series_skipped` says why), as the case shows it: its
 * first rows, which are the measurement itself.
 */
export type FoundComputedRowsCaseEvidence = FoundComputedBase & {
  series_skipped?: SeriesSkipReason;
  row_count: number;
  /** The sorted names of the columns with a value in `rows`. */
  columns: string[];
};

export type FoundComputedCaseEvidence = FoundSeriesCaseEvidence | FoundComputedRowsCaseEvidence;

/**
 * One evidence item, by status:
 * - `found`: the query returned rows. A `documents` item lists the count and columns of the first
 *   ones, and the judge reads them with a tool; a `computed` item is a series, with flat series fields
 *   and no rows, or holds its first rows. What a `found` item says about its rows:
 *   - `row_count`: the rows the item shows, at most `EVIDENCE_MAX_ROWS`; a series item shows none.
 *   - `rows_read` (`computed` only): the rows the query returned, up to `COMPUTED_SERIES_MAX_ROWS`,
 *     which the series fields cover.
 *   - `rows_truncated`: the query returned more rows than it is read up to; showing fewer rows than
 *     were read does not set it.
 * - `empty`: the query ran and returned nothing to read. No evidence, never a refutation.
 * - `error`: the query failed, timed out or was aborted. No evidence.
 * - `skipped`: the query was not read, for the run's query cap, or dropped for the case's size
 *   budget (and then it has no `query`; a cap skip dropped for size keeps its reason and loses its
 *   `query` too). Not evidence either way.
 */
export type CaseEvidence = CaseEvidenceBase &
  (
    | ({ query: string } & (
        | FoundDocumentsCaseEvidence
        | FoundComputedCaseEvidence
        | EmptyEvidence
        | ErroredEvidence
      ))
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
}

/** What `buildCase` takes, by the kind of case. */
export type BuildCaseParams =
  | (BuildCaseBaseParams & { kind: 'new_event' })
  | (BuildCaseBaseParams & { kind: 'join'; candidates: CaseCandidate[] })
  | (BuildCaseBaseParams & { kind: 'new_episode'; event: CaseEvent });
