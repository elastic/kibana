/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import { SEVERITY_OPTIONS } from '@kbn/significant-events-schema';
import type { DetectionSignal } from '../../../common/detection_signal';
import type { MemberPatch } from '../../../common/identity';
import type { TriagerResult } from '../../../common/detection_triage';
import type { SignalTriage } from '../../../common/signal_triage';
import type { JoinEvent } from '../../../common/join_candidates';
import type { EngineEvent, EventMember } from '../events/event_store';
import type { CaseEvent, CaseMember } from '../triager_case/triager_case_types';
import type { SignalEvidenceRef } from '../triager_case/detection_case_builder';

function toCaseMember(member: EventMember): CaseMember {
  const {
    group_hash: groupHash,
    title,
    evidence_esql: query,
    source_id: sourceId,
    entity,
    strategy,
    unit,
    importance,
    value,
    bucket_start: bucketStart,
    last_seen: lastSeen,
    ki_id: kiId,
  } = member;
  return {
    group_hash: groupHash,
    title,
    evidence_esql: query,
    source_id: sourceId ?? '',
    entity,
    strategy,
    unit,
    importance,
    measure: { value, unit },
    window: {
      from: new Date(bucketStart).toISOString(),
      to: new Date(lastSeen).toISOString(),
    },
    ki_id: kiId,
  };
}

export const toCaseEvent = (event: EngineEvent): CaseEvent => ({
  id: event.event_id,
  title: event.title,
  summary: event.summary,
  status: event.status,
  severity: event.severity,
  members: event.members.map(toCaseMember),
});

export const isOpenEvent = (event: EngineEvent): boolean =>
  event.status === 'active' || event.status === 'recovering';

export const toJoinEvent = (event: EngineEvent): JoinEvent => ({
  event_id: event.event_id,
  created_at: event.created_at,
  reopened_at: event.episode.started_at,
  members: event.members.map(({ source_id: sourceId, nodes, entity, last_seen: lastSeen }) => ({
    source_id: sourceId ?? '',
    nodes,
    entity,
    last_seen: lastSeen,
  })),
});

export const toMemberEvidenceRef = (member: EventMember): SignalEvidenceRef => ({
  caseId: member.group_hash,
  strategy: member.strategy,
  strategyVersion: member.strategy_version,
  fingerprint: member.fingerprint,
  source_id: member.source_id,
  bucketStart: member.bucket_start,
  fromQueue: true,
});

/** Computes the next event document from the final outcome, before either document is written. */
export function applyTriageOutcome({
  signal,
  triage,
  threshold,
  nodes,
  triagerResult,
  current,
  memberPatch,
  readingId,
  now,
}: {
  signal: DetectionSignal;
  triage: SignalTriage;
  threshold: number | null;
  nodes: readonly string[];
  triagerResult?: TriagerResult;
  current?: EngineEvent;
  memberPatch?: MemberPatch;
  readingId: string;
  now: number;
}): EngineEvent | undefined {
  const { event_id: eventId, outcome } = triage;
  if (!eventId || outcome === 'held_by_dismissal') {
    return undefined;
  }
  const { data, group_hash: groupHash, space_id: spaceId } = signal;
  if (outcome !== 'new_event' && !current) {
    throw new Error(`Missing working event [${eventId}]`);
  }
  if (data.value === undefined || !Number.isFinite(data.value)) {
    throw new Error('An event member needs a measured value');
  }
  const startsEpisode = outcome === 'new_event' || outcome === 'reopened';
  const narrative = startsEpisode
    ? (triagerResult?.answer ?? triagerResult?.template)
    : triagerResult?.answer;
  const measuredSeverity = triagerResult?.severity ?? current?.severity ?? 'medium';
  const severity =
    current &&
    !startsEpisode &&
    SEVERITY_OPTIONS.indexOf(current.severity) < SEVERITY_OPTIONS.indexOf(measuredSeverity)
      ? current.severity
      : measuredSeverity;
  const members = startsEpisode ? [] : (current?.members ?? []);
  const previous = members.find(({ group_hash: id }) => id === groupHash);
  const firstSeen = previous?.first_seen ?? data.bucket_start;
  const peakValue =
    memberPatch?.peak_value ?? Math.max(previous?.peak_value ?? data.value, data.value);
  const nextMember: EventMember =
    previous && data.bucket_end < previous.last_seen
      ? {
          ...previous,
          last_seen: memberPatch?.last_seen ?? previous.last_seen,
          peak_value: peakValue,
        }
      : {
          group_hash: groupHash,
          first_seen: firstSeen,
          last_seen: memberPatch?.last_seen ?? data.bucket_end,
          bucket_start: data.bucket_start,
          value: memberPatch?.value ?? data.value,
          peak_value: peakValue,
          threshold: memberPatch?.threshold === undefined ? threshold : memberPatch.threshold,
          source_id: data.source_id,
          strategy: data.strategy,
          strategy_version: data.strategy_version,
          fingerprint: data.fingerprint,
          entity: data.entity,
          title: data.title,
          unit: data.unit,
          importance: data.importance,
          evidence_esql: memberPatch?.evidence_esql ?? data.evidence_esql,
          nodes: [...nodes],
          ki_id: typeof data.details.ki_id === 'string' ? data.details.ki_id : undefined,
        };
  const previousEpisodes = current?.previous_episodes ?? [];
  return {
    space_id: spaceId,
    event_id: eventId,
    last_reading_id: readingId,
    status: startsEpisode ? 'active' : (current?.status ?? 'active'),
    created_at: current?.created_at ?? data.bucket_start,
    opened_at: current?.opened_at ?? now,
    opening_strategy: current?.opening_strategy ?? data.strategy,
    title: narrative?.title ?? current?.title ?? data.title,
    summary: narrative?.summary ?? current?.summary ?? data.description,
    severity,
    episode:
      startsEpisode || !current ? { id: uuidv4(), started_at: data.bucket_start } : current.episode,
    previous_episodes:
      outcome === 'reopened' && current?.episode.ended_at !== undefined
        ? [
            ...previousEpisodes,
            {
              started_at: current.episode.started_at,
              id: current.episode.id,
              ended_at: current.episode.ended_at,
              members: current.members.map(({ group_hash, first_seen }) => ({
                group_hash,
                first_seen,
              })),
            },
          ]
        : previousEpisodes,
    members: [...members.filter(({ group_hash: id }) => id !== groupHash), nextMember],
  };
}
