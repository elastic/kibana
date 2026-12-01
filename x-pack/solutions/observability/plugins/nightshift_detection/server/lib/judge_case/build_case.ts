/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { cutText } from '../../utils/string_utils';
import { JUDGE_CASE_SETTINGS, SIGNAL_EVIDENCE_ID } from './constants';
import type {
  EvidenceRow,
  FoundComputedEvidence,
  FoundEvidence,
  ReadEvidenceResult,
} from './evidence_types';
import type {
  BuildCaseParams,
  CaseAlert,
  CaseCandidate,
  CaseCandidateSummary,
  CaseEvent,
  CaseEventSummary,
  CaseEvidence,
  CaseMember,
  CaseOmitted,
  CaseSignal,
  CaseSkippedEvidence,
  FoundComputedCaseEvidence,
  FoundDocumentsCaseEvidence,
  JudgeCase,
} from './judge_case_types';
import { trimToBudget } from './trim_to_budget';

const {
  max_candidates: MAX_CANDIDATES,
  members_per_event: MEMBERS_PER_EVENT,
  member_computed_rows: MEMBER_COMPUTED_ROWS,
  max_reasons: MAX_REASONS,
  max_alerts: MAX_ALERTS,
  max_notes: MAX_NOTES,
  text_max_length: TEXT_MAX_LENGTH,
} = JUDGE_CASE_SETTINGS;

/** A query to read, in the order of its evidence id. */
interface PlannedItem {
  id: string;
  title: string;
  query: string;
  earlierEpisode: boolean;
  /** Evidence of an event's member, not of the signal itself. */
  member: boolean;
}

/** A read result as an evidence item carries it. */
type CaseReadResult =
  | FoundDocumentsCaseEvidence
  | FoundComputedCaseEvidence
  | Exclude<ReadEvidenceResult, FoundEvidence>;

/** An event as the case shows it, and what reading its members asks for. */
interface PlannedEvent {
  summary: CaseEventSummary;
  items: PlannedItem[];
  omittedMembers: number;
}

/** Cuts a free-text string the caller gave to the case's text limit. */
const cutFreeText = (text: string): string => cutText(text, TEXT_MAX_LENGTH).text;

interface PlanEventParams {
  event: CaseEvent;
  signal: CaseSignal;
  firstNumber: number;
  earlierEpisode: boolean;
  /** The queries already planned in the case, E1's included; shared across events and updated here. */
  plannedQueries: Set<string>;
}

/**
 * Plans the evidence of up to {@link MEMBERS_PER_EVENT} members of the event, numbering from
 * `firstNumber`. In a join the signal's own series is skipped: its evidence is E1. In a new episode
 * a member of that series is an earlier reading, so it stays. A member whose query is already
 * planned is skipped and counted as omitted: its rows would repeat under a second id.
 */
const planEvent = ({
  event,
  signal,
  firstNumber,
  earlierEpisode,
  plannedQueries,
}: PlanEventParams): PlannedEvent => {
  const others = event.members.filter(
    (member) => earlierEpisode || member.group_hash !== signal.group_hash
  );
  const kept: CaseMember[] = [];
  for (const member of others) {
    if (kept.length >= MEMBERS_PER_EVENT) {
      break;
    }
    if (!plannedQueries.has(member.evidence_esql)) {
      plannedQueries.add(member.evidence_esql);
      kept.push(member);
    }
  }
  const items = kept.map((member: CaseMember, index): PlannedItem => ({
    id: `E${firstNumber + index}`,
    title: cutFreeText(member.title),
    query: member.evidence_esql,
    earlierEpisode,
    member: true,
  }));
  const { members: _members, ...eventFields } = event;
  return {
    summary: {
      ...eventFields,
      title: cutFreeText(event.title),
      summary: cutFreeText(event.summary),
      members: kept.map(({ evidence_esql: _query, ...member }, index) => ({
        ...member,
        title: cutFreeText(member.title),
        evidence_id: items[index].id,
      })),
    },
    items,
    omittedMembers: others.length - kept.length,
  };
};

/** Drops the columns that have no value in any of the rows, so they do not count against the budget. */
const dropEmptyColumns = (rows: EvidenceRow[]): EvidenceRow[] => {
  const withValue = new Set(
    rows.flatMap((row) =>
      Object.entries(row)
        .filter(([, cell]) => cell !== null)
        .map(([column]) => column)
    )
  );
  return rows.map((row) =>
    Object.fromEntries(Object.entries(row).filter(([column]) => withValue.has(column)))
  );
};

const hasValue = (row: EvidenceRow): boolean => Object.values(row).some((cell) => cell !== null);

/**
 * The first rows of a member that have a value in some column, so an empty head does not hide the
 * rows that do. When no row has a value, the first rows stay: the query matched, with empty cells.
 */
const pickMemberRows = (rows: EvidenceRow[]): EvidenceRow[] => {
  const withValue = rows.filter(hasValue).slice(0, MEMBER_COMPUTED_ROWS);
  return withValue.length > 0 ? withValue : rows.slice(0, MEMBER_COMPUTED_ROWS);
};

/**
 * A member's `computed` evidence is context for a join, so the case holds fewer of its rows than
 * the signal's own, and only the columns that have a value in the kept rows. `cells_truncated`
 * keeps describing the sample the query returned, before this cut.
 */
const limitMemberRows = (result: FoundComputedEvidence): FoundComputedEvidence => {
  const picked = pickMemberRows(result.rows);
  return {
    ...result,
    rows: dropEmptyColumns(picked),
    rows_truncated: result.rows_truncated || picked.length < result.rows.length,
  };
};

/** The sorted names of the rows' columns: a kept row holds only columns with a value in some row. */
const toColumns = (rows: EvidenceRow[]): string[] =>
  [...new Set(rows.flatMap((row) => Object.keys(row)))].sort();

/**
 * A read result as the case shows it. A `documents` item lists the count and columns of the rows
 * the reader holds, uncut, never their values: the judge reads those same rows with a tool. A
 * `computed` item holds its rows, a member's cut to fewer than E1's first.
 */
const toCaseResult = (result: ReadEvidenceResult, member: boolean): CaseReadResult => {
  if (result.result !== 'found') {
    return result;
  }
  if (result.kind === 'documents') {
    return {
      result: 'found',
      kind: 'documents',
      row_count: result.rows.length,
      rows_truncated: result.rows_truncated,
      columns: toColumns(result.rows),
    };
  }
  const kept = member ? limitMemberRows(result) : result;
  const { rows, rows_truncated: rowsTruncated } = kept;
  return {
    result: 'found',
    kind: 'computed',
    row_count: rows.length,
    rows,
    rows_truncated: rowsTruncated,
    cells_truncated: kept.cells_truncated,
    columns: toColumns(rows),
  };
};

const toEvidence = (item: PlannedItem, result: ReadEvidenceResult): CaseEvidence => ({
  id: item.id,
  ...(item.earlierEpisode ? { earlier_episode: true } : {}),
  title: item.title,
  query: item.query,
  ...toCaseResult(result, item.member),
});

/** How many items were not read, by why. */
const countSkippedEvidence = (evidence: CaseEvidence[]): CaseSkippedEvidence => ({
  query_cap: evidence.filter((item) => item.result === 'skipped' && item.reason === 'query_cap')
    .length,
  case_budget: evidence.filter((item) => item.result === 'skipped' && item.reason === 'case_budget')
    .length,
});

const keepAlerts = (alerts: CaseAlert[]): CaseAlert[] =>
  alerts.slice(0, MAX_ALERTS).map((alert) => ({ ...alert, title: cutFreeText(alert.title) }));

/**
 * Builds the case the judge reads for one signal: its own evidence as E1, the evidence of up to
 * two members of each candidate event (or of the closed event) as E2 to En, the alerts and the
 * notes, within a size budget. All evidence is read in the same tick, in id order, so a query cap
 * that falls inside the case skips its last items and never E1 before a member. A query already
 * read in the run is not run again: that is the reader's memo. It does not throw for a failed,
 * empty or skipped item; they stay in the case with their status.
 */
export const buildCase = async (params: BuildCaseParams): Promise<JudgeCase> => {
  const { kind, signal, reader, alerts, notes, maxEvidenceChars } = params;

  const planned: PlannedItem[] = [
    {
      id: SIGNAL_EVIDENCE_ID,
      title: cutFreeText(signal.data.title),
      query: signal.data.evidence_esql,
      earlierEpisode: false,
      member: false,
    },
  ];
  const plannedQueries = new Set([signal.data.evidence_esql]);
  const omitted: CaseOmitted = {
    candidates: 0,
    members: 0,
    reasons: 0,
    alerts: 0,
    notes: 0,
  };
  let candidates: CaseCandidateSummary[] = [];
  let closedEvent: CaseEventSummary | undefined;

  if (params.kind === 'join') {
    const kept: CaseCandidate[] = params.candidates.slice(0, MAX_CANDIDATES);
    omitted.candidates = params.candidates.length - kept.length;
    candidates = kept.map((candidate) => {
      const plan = planEvent({
        event: candidate.event,
        signal,
        firstNumber: planned.length + 1,
        earlierEpisode: false,
        plannedQueries,
      });
      planned.push(...plan.items);
      omitted.members += plan.omittedMembers;
      omitted.reasons += Math.max(0, candidate.reasons.length - MAX_REASONS);
      return {
        event: plan.summary,
        relation: candidate.relation,
        score: candidate.score,
        reasons: candidate.reasons.slice(0, MAX_REASONS).map(cutFreeText),
      };
    });
  }
  if (params.kind === 'new_episode') {
    const plan = planEvent({
      event: params.event,
      signal,
      firstNumber: planned.length + 1,
      earlierEpisode: true,
      plannedQueries,
    });
    planned.push(...plan.items);
    omitted.members += plan.omittedMembers;
    closedEvent = plan.summary;
  }
  omitted.alerts = Math.max(0, alerts.length - MAX_ALERTS);
  omitted.notes = Math.max(0, notes.length - MAX_NOTES);

  const results = await Promise.all(planned.map(({ query }) => reader.read(query)));
  const evidence = planned.map((item, index) => toEvidence(item, results[index]));

  const { evidence: fitted, budget } = trimToBudget({
    evidence,
    maxEvidenceChars,
  });

  return {
    kind,
    signal,
    candidates,
    ...(closedEvent ? { closed_event: closedEvent } : {}),
    alerts: keepAlerts(alerts),
    notes: notes.slice(0, MAX_NOTES).map(cutFreeText),
    evidence: fitted,
    omitted,
    skipped_evidence: countSkippedEvidence(fitted),
    budget,
  };
};
