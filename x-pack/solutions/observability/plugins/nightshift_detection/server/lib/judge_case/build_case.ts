/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { cutText } from '../../utils/string_utils';
import { JUDGE_CASE_SETTINGS, SIGNAL_EVIDENCE_ID } from './constants';
import type { FoundEvidence, ReadEvidenceResult } from './evidence_types';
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
  FoundRowsCaseEvidence,
} from './judge_case_types';
import { trimToBudget } from './trim_to_budget';

const {
  max_candidates: MAX_CANDIDATES,
  members_per_event: MEMBERS_PER_EVENT,
  unread_member_titles_per_event: UNREAD_MEMBER_TITLES_PER_EVENT,
  max_reasons: MAX_REASONS,
  text_max_length: TEXT_MAX_LENGTH,
} = JUDGE_CASE_SETTINGS;

/** A query to read, in the order of its evidence id. */
interface PlannedItem {
  id: string;
  /** A member's title; E1 has none. */
  title?: string;
  /** The knowledge indicator the query comes from, when the signal or the member says. */
  ki_id?: string;
  query: string;
}

/** A read result as an evidence item carries it. */
type CaseReadResult = FoundRowsCaseEvidence | Exclude<ReadEvidenceResult, FoundEvidence>;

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
  /** Keeps the signal's own series: true for a new episode, and for a batch's join case. */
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
    ...(member.ki_id === undefined ? {} : { ki_id: member.ki_id }),
    query: member.evidence_esql,
  }));
  const { members: _members, symptom_hypothesis: hypothesis, ...eventFields } = event;
  // A member whose query is planned under another id is a repeat, not an unread one.
  const unreadTitles = others
    .filter((member) => !kept.includes(member) && !plannedQueries.has(member.evidence_esql))
    .slice(0, UNREAD_MEMBER_TITLES_PER_EVENT)
    .map(({ title }) => cutFreeText(title));
  return {
    summary: {
      ...eventFields,
      title: cutFreeText(event.title),
      summary: cutFreeText(event.summary),
      ...(hypothesis === undefined ? {} : { symptom_hypothesis: cutFreeText(hypothesis) }),
      ...(unreadTitles.length === 0 ? {} : { unread_member_titles: unreadTitles }),
      members: kept.map(({ evidence_esql: _query, ki_id: _kiId, ...member }, index) => ({
        ...member,
        title: cutFreeText(member.title),
        evidence_id: items[index].id,
      })),
    },
    items,
    omittedMembers: others.length - kept.length,
  };
};

/**
 * A read result as the case shows it, never with row values or column names: the judge reads the
 * rows the reader holds, every column included, with a tool. A found result is `result: 'found'`
 * and nothing else: a pointer, with its `id` and `query`. `empty`, `error` and `skipped` keep their
 * `result`, which is all they say.
 */
const toCaseResult = (result: ReadEvidenceResult): CaseReadResult =>
  result.result === 'found' ? { result: 'found' } : result;

const toEvidence = (item: PlannedItem, result: ReadEvidenceResult): CaseEvidence => ({
  id: item.id,
  ...(item.title === undefined ? {} : { title: item.title }),
  ...(item.ki_id === undefined ? {} : { ki_id: item.ki_id }),
  query: item.query,
  ...toCaseResult(result),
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
 * `measure`. `details.ki_id` moves to the `ki_id` of the evidence item (E1); `details.linked_feature_ids`
 * stays: the judge's tools take it, and join scoring reads it as the signal's nodes.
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
    status,
    data,
  } = signal;
  const {
    value,
    unit,
    title,
    description,
    importance,
    strategy,
    fingerprint: _fingerprint,
    rule_id: _ruleId,
    source_id: sourceId,
    strategy_version: _strategyVersion,
    evidence_esql: _query,
    role: _role,
    compare_with_normal: _compareWithNormal,
    quiet_period_minutes: _quietPeriodMinutes,
    bucket_start: bucketStart,
    bucket_end: bucketEnd,
    entity,
    details,
  } = data;
  const { value_is: valueIs, source_title: sourceTitle, ki_id: _kiId, ...otherDetails } = details;
  const isEntityNamedBySourceId =
    entity.type === 'source' && entity.name === sourceId && typeof sourceTitle === 'string';
  return {
    title,
    description,
    importance,
    entity: { ...entity, name: isEntityNamedBySourceId ? sourceTitle : entity.name },
    status,
    ...(severity ? { severity } : {}),
    window: { from: new Date(bucketStart).toISOString(), to: new Date(bucketEnd).toISOString() },
    measure: {
      ...(value === undefined ? {} : { value }),
      unit,
      ...(typeof valueIs === 'string' ? { meaning: valueIs } : {}),
    },
    strategy,
    details: {
      ...otherDetails,
      ...(sourceTitle !== undefined && !isEntityNamedBySourceId
        ? { source_title: sourceTitle }
        : {}),
    },
  };
};

/**
 * Builds the case the judge reads for one signal: its own evidence as E1, the evidence of up to
 * two members of each candidate event (or of the closed event) as E2 to En, within a size
 * budget. All evidence is read in the same tick, in id order, so a query cap
 * that falls inside the case skips its last items and never E1 before a member. A query already
 * read in the run is not run again: that is the reader's memo. It does not throw for a failed,
 * empty or skipped item; they stay in the case with their status. With an `activity` log, a case
 * that has items skipped for the query cap records one entry naming its signal.
 */
export const buildCase = async (params: BuildCaseParams): Promise<BuiltCase> => {
  const { kind, signal, reader, maxEvidenceChars, activity } = params;

  const { ki_id: kiId } = signal.data.details;
  const planned: PlannedItem[] = [
    {
      id: SIGNAL_EVIDENCE_ID,
      ...(typeof kiId === 'string' ? { ki_id: kiId } : {}),
      query: signal.data.evidence_esql,
    },
  ];
  const plannedQueries = new Set([signal.data.evidence_esql]);
  const omitted: CaseOmitted = {
    candidates: 0,
    members: 0,
    reasons: 0,
  };
  let candidates: CaseCandidateSummary[] = [];
  let omittedCandidates = 0;
  let closedEvent: CaseEventSummary | undefined;

  if (params.kind === 'join') {
    const kept: CaseCandidate[] = params.candidates.slice(0, MAX_CANDIDATES);
    omitted.candidates = params.candidates.length - kept.length;
    const decisionOmitted = Math.trunc(params.omittedCandidates ?? 0);
    // A count: NaN is none, anything else is clamped to a whole number in [0, MAX_SAFE_INTEGER].
    omittedCandidates =
      omitted.candidates +
      (Number.isNaN(decisionOmitted)
        ? 0
        : Math.min(Math.max(0, decisionOmitted), Number.MAX_SAFE_INTEGER));
    candidates = kept.map((candidate) => {
      const plan = planEvent({
        event: candidate.event,
        signal,
        firstNumber: planned.length + 1,
        earlierEpisode: params.keepOwnSeries === true,
        plannedQueries,
      });
      planned.push(...plan.items);
      omitted.members += plan.omittedMembers;
      omitted.reasons += Math.max(0, candidate.reasons.length - MAX_REASONS);
      return {
        event: plan.summary,
        relation: candidate.relation,
        via: candidate.via,
        minutes_apart: candidate.minutes_apart,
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

  // Probably temporary. The case runs every evidence query only to tell found, empty, error and
  // skipped, and to warm the run's reader for the judge's tools. What the case runs, if anything,
  // depends on what the judge needs (#2077): this can move out of the case and into those tools.
  const results = await Promise.all(planned.map(({ query }) => reader.read(query)));
  const evidence = planned.map((item, index) => toEvidence(item, results[index]));

  const { evidence: fitted, budget } = trimToBudget({
    evidence,
    maxEvidenceChars,
  });

  const skippedEvidence = countSkippedEvidence(fitted);
  if (activity && skippedEvidence.query_cap > 0) {
    activity.record({
      step: 'cap',
      action: 'evidence_query_cap',
      message: `Evidence query cap of ${reader.stats().max_queries} reached: ${
        skippedEvidence.query_cap
      } of ${fitted.length} evidence items of the ${kind} case for "${signal.data.title}" were not read`,
      strategy: signal.data.strategy,
      signal_group_hash: signal.group_hash,
      count: skippedEvidence.query_cap,
    });
  }

  return {
    case: {
      kind,
      signal: toSignalView(signal),
      ...(candidates.length > 0 ? { candidates } : {}),
      ...(omittedCandidates > 0 ? { omitted_candidates: omittedCandidates } : {}),
      ...(closedEvent ? { closed_event: closedEvent } : {}),
      evidence: fitted,
    },
    diagnostics: {
      omitted,
      skipped_evidence: skippedEvidence,
      budget,
    },
  };
};
