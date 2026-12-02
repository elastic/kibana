/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { cutText } from '../../utils/string_utils';
import { JUDGE_CASE_SETTINGS, SIGNAL_EVIDENCE_ID } from './constants';
import type { EvidenceRow, FoundEvidence, ReadEvidenceResult } from './evidence_types';
import type {
  BuildCaseParams,
  CaseCandidate,
  CaseCandidateSummary,
  CaseEvent,
  CaseEventSummary,
  CaseEvidence,
  CaseMember,
  CaseOmitted,
  CaseSignal,
  CaseSignalView,
  CaseSkippedEvidence,
  BuiltCase,
  FoundComputedCaseEvidence,
  FoundDocumentsCaseEvidence,
} from './judge_case_types';
import { trimToBudget } from './trim_to_budget';

const {
  max_candidates: MAX_CANDIDATES,
  members_per_event: MEMBERS_PER_EVENT,
  member_computed_rows: MEMBER_COMPUTED_ROWS,
  max_reasons: MAX_REASONS,
  text_max_length: TEXT_MAX_LENGTH,
} = JUDGE_CASE_SETTINGS;

/** A query to read, in the order of its evidence id. */
interface PlannedItem {
  id: string;
  /** A member's title; E1 has none. */
  title?: string;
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
 * The first rows of a member's `computed` rows that have a value in some column, so an empty head
 * does not hide the rows that do. When no row has a value, the first rows stay: the query matched,
 * with empty cells.
 */
const limitMemberRows = (rows: EvidenceRow[]): EvidenceRow[] => {
  const withValue = rows.filter(hasValue).slice(0, MEMBER_COMPUTED_ROWS);
  return withValue.length > 0 ? withValue : rows.slice(0, MEMBER_COMPUTED_ROWS);
};

/** The sorted names of the rows' columns: a row holds only columns with a value in some row. */
const toColumns = (rows: EvidenceRow[]): string[] =>
  [...new Set(rows.flatMap((row) => Object.keys(row)))].sort();

/**
 * A read result as the case shows it. A `documents` item lists the count and columns of the rows
 * the reader holds, uncut, never their values: the judge reads those same rows with a tool. A
 * `computed` item that is a series holds its series fields and no rows, a member's too: they are
 * small. Any other `computed` item holds its first rows, a member's cut to fewer than E1's.
 * `rows_truncated` and `rows_read` describe the rows the query returned, not the rows kept.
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
  if ('nonzero_row_ranges' in result) {
    const { from, to, nonzero_row_ranges, ranges_omitted, last_row_value, rows_read } = result;
    return {
      result: 'found',
      kind: 'computed',
      rows_read: rows_read ?? result.rows.length,
      from,
      to,
      nonzero_row_ranges,
      ...(ranges_omitted ? { ranges_omitted } : {}),
      last_row_value,
    };
  }
  const rows = dropEmptyColumns(member ? limitMemberRows(result.rows) : result.rows);
  return {
    ...result,
    row_count: rows.length,
    rows,
    columns: toColumns(rows),
  };
};

const toEvidence = (item: PlannedItem, result: ReadEvidenceResult): CaseEvidence => ({
  id: item.id,
  ...(item.earlierEpisode ? { earlier_episode: true } : {}),
  ...(item.title === undefined ? {} : { title: item.title }),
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

/**
 * Projects the stored signal for the judge: a denylist, because strategies other than Known failures
 * have other `details`. An entity named by the source's id takes the source's title when there is
 * one, which `details` then does not repeat. The value, its unit and `details.value_is` become one
 * `measure`. `details.ki_id` and `details.linked_feature_ids` stay: the judge's tools take them.
 */
const toSignalView = (signal: CaseSignal): CaseSignalView => {
  const {
    group_hash: _groupHash,
    type: _type,
    source: _source,
    space_id: _spaceId,
    scheduled_timestamp: _scheduledTimestamp,
    '@timestamp': _timestamp,
    severity,
    data,
    ...rest
  } = signal;
  const {
    value,
    unit,
    fingerprint: _fingerprint,
    rule_id: _ruleId,
    source_id: sourceId,
    strategy_version: _strategyVersion,
    evidence_esql: _query,
    role: _role,
    compare_with_normal: _compareWithNormal,
    quiet_period_minutes: _quietPeriodMinutes,
    bucket_start: _bucketStart,
    bucket_end: bucketEnd,
    entity,
    details,
    ...dataRest
  } = data;
  const { value_is: valueIs, source_title: sourceTitle, ...otherDetails } = details;
  const titleNamesEntity = entity.name === sourceId && typeof sourceTitle === 'string';
  return {
    ...rest,
    ...(severity ? { severity } : {}),
    as_of: new Date(bucketEnd).toISOString(),
    measure: {
      ...(value === undefined ? {} : { value }),
      unit,
      ...(typeof valueIs === 'string' ? { is: valueIs } : {}),
    },
    data: {
      ...dataRest,
      entity: { ...entity, name: titleNamesEntity ? sourceTitle : entity.name },
      details: {
        ...otherDetails,
        ...(sourceTitle !== undefined && !titleNamesEntity ? { source_title: sourceTitle } : {}),
      },
    },
  };
};

/**
 * Builds the case the judge reads for one signal: its own evidence as E1, the evidence of up to
 * two members of each candidate event (or of the closed event) as E2 to En, within a size
 * budget. All evidence is read in the same tick, in id order, so a query cap
 * that falls inside the case skips its last items and never E1 before a member. A query already
 * read in the run is not run again: that is the reader's memo. It does not throw for a failed,
 * empty or skipped item; they stay in the case with their status.
 */
export const buildCase = async (params: BuildCaseParams): Promise<BuiltCase> => {
  const { kind, signal, reader, maxEvidenceChars } = params;

  const planned: PlannedItem[] = [
    {
      id: SIGNAL_EVIDENCE_ID,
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

  const results = await Promise.all(planned.map(({ query }) => reader.read(query)));
  const evidence = planned.map((item, index) => toEvidence(item, results[index]));

  const { evidence: fitted, budget } = trimToBudget({
    evidence,
    maxEvidenceChars,
  });

  return {
    case: {
      kind,
      signal: toSignalView(signal),
      ...(candidates.length > 0 ? { candidates } : {}),
      ...(closedEvent ? { closed_event: closedEvent } : {}),
      evidence: fitted,
    },
    diagnostics: {
      omitted,
      skipped_evidence: countSkippedEvidence(fitted),
      budget,
    },
  };
};
