/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PROJECT_ROUTING_ALL } from '@kbn/cps-server-utils';
import { MAX_TEXT_LENGTH } from '../../../common/detection_signal';
import { DAY_MS, HOUR_MS, MINUTE_MS } from '../../../common/time';
import { cutText } from '../../utils/string_utils';
import { GROUNDING_BOUNDS } from '../grounding/grounding_limits';
import {
  compileCountEvidenceQuery,
  compileDataStartQuery,
  toMinuteSeries,
} from '../strategies/known_failures/compile_known_failure_query';
import { KNOWN_FAILURES_STRATEGY_ID } from '../strategies/known_failures/constants';
import { parseEvidenceQuery } from '../strategies/known_failures/parse_evidence_query';
import { JUDGE_CASE_SETTINGS, SIGNAL_EVIDENCE_ID } from './constants';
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
  BuiltCase,
} from './judge_case_types';

const {
  max_candidates: MAX_CANDIDATES,
  members_per_event: MEMBERS_PER_EVENT,
  unread_member_titles_per_event: UNREAD_MEMBER_TITLES_PER_EVENT,
  max_reasons: MAX_REASONS,
  text_max_length: TEXT_MAX_LENGTH,
} = JUDGE_CASE_SETTINGS;

/** An event as the case shows it, and the evidence its members plan. */
interface PlannedEvent {
  summary: CaseEventSummary;
  items: CaseEvidence[];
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
  /** The evidence id of each query already planned in the case, E1's included; updated here. */
  plannedQueries: Map<string, string>;
}

/**
 * Plans the evidence of up to {@link MEMBERS_PER_EVENT} members of the event, numbering from
 * `firstNumber`. In a join the signal's own series is skipped: its evidence is E1. In a new episode
 * a member of that series is an earlier reading, so it stays. A member whose query is already
 * planned is shown under that query's evidence id and takes no evidence slot, up to the same limit.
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
  const items: CaseEvidence[] = [];
  const kept: Array<{ member: CaseMember; evidenceId: string }> = [];
  let repeats = 0;
  for (const member of others) {
    const plannedId = plannedQueries.get(member.evidence_esql);
    if (plannedId !== undefined) {
      if (repeats < MEMBERS_PER_EVENT) {
        repeats++;
        kept.push({ member, evidenceId: plannedId });
      }
    } else if (items.length < MEMBERS_PER_EVENT) {
      const id = `E${firstNumber + items.length}`;
      plannedQueries.set(member.evidence_esql, id);
      items.push({
        id,
        title: cutFreeText(member.title),
        ...(member.ki_id === undefined ? {} : { ki_id: member.ki_id }),
        query: member.evidence_esql,
      });
      kept.push({ member, evidenceId: id });
    }
  }
  const { members: _members, symptom_hypothesis: hypothesis, ...eventFields } = event;
  // A repeat shown above is not unread; one past the repeat limit is listed by its title.
  const keptMembers = new Set(kept.map(({ member }) => member));
  const unreadTitles = others
    .filter((member) => !keptMembers.has(member))
    .slice(0, UNREAD_MEMBER_TITLES_PER_EVENT)
    .map(({ title }) => cutFreeText(title));
  return {
    summary: {
      ...eventFields,
      title: cutFreeText(event.title),
      summary: cutFreeText(event.summary),
      ...(hypothesis === undefined ? {} : { symptom_hypothesis: cutFreeText(hypothesis) }),
      ...(unreadTitles.length === 0 ? {} : { unread_member_titles: unreadTitles }),
      members: kept.map(
        ({ member: { evidence_esql: _query, ki_id: _kiId, ...member }, evidenceId }) => ({
          ...member,
          title: cutFreeText(member.title),
          evidence_id: evidenceId,
        })
      ),
    },
    items,
    omittedMembers: others.length - kept.length,
  };
};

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

const planSignalMeasurements = ({ data }: CaseSignal): Pick<CaseEvidence, 'series' | 'history'> => {
  const {
    evidence_history_esql: query,
    evidence_history_start_esql: dataStartQuery,
    evidence_series_esql: seriesQuery,
  } = data;
  const planned = {
    ...(seriesQuery && {
      series: { query: seriesQuery, split_at: new Date(data.bucket_start).toISOString() },
    }),
    ...(query && dataStartQuery && { history: { query, data_start_query: dataStartQuery } }),
  };
  if (planned.history || data.strategy !== KNOWN_FAILURES_STRATEGY_ID) return planned;

  // Recover the filters from the stored evidence so replay can also ground older engine signals.
  const evidence = parseEvidenceQuery(data.evidence_esql, { includeTimeRange: false });
  if ('reason' in evidence) return planned;
  const { project_routing: routing } = evidence.settings;
  if (routing !== undefined && routing !== PROJECT_ROUTING_ALL) return planned;
  const since = typeof data.details.since === 'string' ? Date.parse(data.details.since) : NaN;
  const change = Number.isFinite(since) && since <= data.bucket_start ? since : data.bucket_start;
  const to = Math.floor(change / HOUR_MS) * HOUR_MS;
  const from = to - GROUNDING_BOUNDS.max_history_days * DAY_MS;
  const range = {
    esql: evidence.population,
    from,
    to,
    cpsEnabled: routing === PROJECT_ROUTING_ALL,
  };
  try {
    if (!planned.series && evidence.kind === 'series' && change === since) {
      // Slow rises store ten-minute buckets. Use minute counts for the same window so the
      // split, freshness check and fallback rates all use the same units as lasting rises.
      const minuteQuery = toMinuteSeries(data.evidence_esql);
      if (minuteQuery) {
        planned.series = { query: minuteQuery, split_at: new Date(change).toISOString() };
      }
    }
    const counts = compileCountEvidenceQuery({ ...range, bucketMinutes: HOUR_MS / MINUTE_MS });
    const dataStart = compileDataStartQuery({ ...range, from: from - HOUR_MS });
    if (counts.length <= MAX_TEXT_LENGTH && dataStart.length <= MAX_TEXT_LENGTH) {
      return {
        ...planned,
        history: { query: counts, data_start_query: dataStart, on_demand: true },
      };
    }
  } catch {
    // The existing evidence is still usable when its filters cannot be counted.
  }
  return planned;
};

/**
 * Builds the case the judge reads for one signal: its own evidence as E1 and the evidence of up to
 * two members of each candidate event (or of the closed event) as E2 to En. It plans the queries
 * and runs none: the judge reads the data it needs with the grounding tools, as the caller.
 */
export const buildCase = (params: BuildCaseParams): BuiltCase => {
  const { kind, signal } = params;

  const { ki_id: kiId } = signal.data.details;
  const planned: CaseEvidence[] = [
    {
      id: SIGNAL_EVIDENCE_ID,
      ...(typeof kiId === 'string' ? { ki_id: kiId } : {}),
      query: signal.data.evidence_esql,
      ...planSignalMeasurements(signal),
    },
  ];
  const plannedQueries = new Map([[signal.data.evidence_esql, SIGNAL_EVIDENCE_ID]]);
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
        ...(candidate.relation === 'working_set'
          ? { relation: candidate.relation }
          : {
              relation: candidate.relation,
              via: candidate.via,
              minutes_apart: candidate.minutes_apart,
              score: candidate.score,
            }),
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

  return {
    case: {
      kind,
      signal: toSignalView(signal),
      ...(candidates.length > 0 ? { candidates } : {}),
      ...(omittedCandidates > 0 ? { omitted_candidates: omittedCandidates } : {}),
      ...(closedEvent ? { closed_event: closedEvent } : {}),
      evidence: planned,
    },
    diagnostics: { omitted },
  };
};
