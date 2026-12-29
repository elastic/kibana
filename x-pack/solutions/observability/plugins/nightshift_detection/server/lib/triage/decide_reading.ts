/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'node:crypto';
import type { ActivityRecord } from '../../../common/activity';
import type { BaselineReading } from '../../../common/baseline_comparison';
import type { DetectionSignal } from '../../../common/detection_signal';
import type { JoinCandidate, JoinDependencies } from '../../../common/join_candidates';
import type { JoinDecisionSettings } from '../../../common/join_decision';
import type { SignalTriage } from '../../../common/signal_triage';
import type { EngineEvent, EventStore } from '../events/event_store';
import { getEventBaselineWindows } from '../events/event_store';
import { compareWithNormal } from './baseline/compare_with_normal';
import { BASELINE_SETTINGS } from './baseline/constants';
import { resolveIdentity } from './identity/resolve_identity';
import { decideJoin } from './joins/decide_join';
import type { NodesByGroup } from './joins/resolve_nodes';
import { scoreJoinCandidates } from './joins/score_join_candidates';
import { toJoinSignal } from './joins/to_join_inputs';

type EventVersion = NonNullable<Parameters<EventStore['write']>[1]>;

export interface EventMutation {
  event: EngineEvent;
  version?: EventVersion;
}

export interface ReadingDecision {
  triage: SignalTriage;
  mutation?: EventMutation;
  activity: ActivityRecord[];
}

type JudgeProposal = { type: 'separate' } | { type: 'refute' } | { type: 'join'; eventId: string };

export interface ReadingDecisionServices {
  joinDecisionSettings?: JoinDecisionSettings;
  readBaseline(
    signal: DetectionSignal
  ): Promise<{ history: readonly BaselineReading[]; evaluatedMinutes: readonly number[] }>;
  readTopology(
    signal: DetectionSignal,
    events: readonly EngineEvent[]
  ): Promise<{ nodes: NodesByGroup; dependencies?: JoinDependencies }>;
  judge(input: {
    kind: 'new_event' | 'join' | 'new_episode';
    signal: DetectionSignal;
    candidates: readonly JoinCandidate[];
  }): Promise<JudgeProposal>;
  canOpen(signal: DetectionSignal): Promise<boolean>;
}

function makeMember(
  signal: DetectionSignal,
  value: number,
  threshold: number | null
): EngineEvent['members'][number] {
  const { data } = signal;
  return {
    group_hash: signal.group_hash,
    strategy: data.strategy,
    fingerprint: data.fingerprint,
    source_id: data.source_id,
    entity: data.entity,
    title: data.title,
    unit: data.unit,
    evidence_esql: data.evidence_esql,
    first_seen: data.bucket_start,
    last_seen: data.bucket_end,
    value,
    peak_value: value,
    threshold,
  };
}

function closedEpisodes(event: EngineEvent): NonNullable<EngineEvent['previous_episodes']> {
  const { ended_at: endedAt } = event.episode;
  if (endedAt === undefined)
    throw new Error(`Missing closed episode for event [${event.event_id}]`);
  return [
    ...(event.previous_episodes ?? []),
    {
      ...event.episode,
      ended_at: endedAt,
      members: event.members.map(({ group_hash: groupHash, first_seen: firstSeen }) => ({
        group_hash: groupHash,
        first_seen: firstSeen,
      })),
    },
  ];
}

const isOpen = ({ status }: EngineEvent): boolean => status === 'active' || status === 'recovering';

/** Evaluates one reading against the state left by earlier readings in the tick. */
export async function decideReading({
  readingId,
  signal,
  workingSet,
  services,
}: {
  readingId: string;
  signal: DetectionSignal;
  workingSet: ReadonlyMap<string, EventMutation>;
  services: ReadingDecisionServices;
}): Promise<ReadingDecision> {
  const events = Array.from(workingSet.values(), ({ event }) => event);
  const { data, status, group_hash: groupHash } = signal;
  const shouldCompare = status === 'breached' && data.compare_with_normal;
  const { history, evaluatedMinutes } = shouldCompare
    ? await services.readBaseline(signal)
    : { history: [], evaluatedMinutes: [] };
  const baseline = compareWithNormal({
    signal: { ...data, status },
    history,
    evaluatedMinutes,
    excludeWindows: shouldCompare
      ? events.flatMap((event) => getEventBaselineWindows(event, groupHash))
      : [],
    settings: BASELINE_SETTINGS,
  });
  const activity: ActivityRecord[] = [];
  const record = (step: ActivityRecord['step'], action: string, message: string) =>
    activity.push({ step, action, message, strategy: data.strategy, signal_group_hash: groupHash });
  if (status !== 'breached') {
    return { triage: { comparison: 'not_compared' }, activity };
  }
  const { comparison, threshold } = baseline;
  record('compare', comparison, baseline.reason);

  const finish = (
    outcome: NonNullable<SignalTriage['outcome']>,
    mutation?: EventMutation,
    reason?: SignalTriage['outcome_reason'],
    eventId = mutation?.event.event_id
  ): ReadingDecision => ({
    triage: {
      comparison,
      outcome,
      ...(eventId === undefined ? {} : { event_id: eventId }),
      ...(reason === undefined ? {} : { outcome_reason: reason }),
    },
    mutation,
    activity,
  });
  if (comparison === 'within_normal' || comparison === 'warming_up') return finish(comparison);
  if (data.value === undefined || !Number.isFinite(data.value)) {
    throw new Error(`Missing value for breached reading [${readingId}]`);
  }

  const member = makeMember(signal, data.value, threshold);
  const identity = resolveIdentity({ signal, events, threshold });
  const mutate = (event: EngineEvent, version?: EventVersion): EventMutation => ({
    event: { ...event, last_reading_id: readingId },
    version,
  });
  const template = { title: data.title, summary: data.description, severity: 'medium' as const };
  if (identity.outcome !== 'none') {
    const stored = workingSet.get(identity.event.event_id);
    if (!stored) throw new Error(`Missing identity event [${identity.event.event_id}]`);
    const { event, version } = stored;
    if (identity.outcome === 'continue') {
      const members = event.members.map((existing) =>
        existing.group_hash === groupHash ? { ...existing, ...identity.patch } : existing
      );
      activity.push(identity.activity);
      return finish('continued', mutate({ ...event, members }, version));
    }
    if (identity.held) {
      record('identity', 'held_by_dismissal', `Event ${event.event_id} is held by dismissal.`);
      return finish('held_by_dismissal', undefined, undefined, event.event_id);
    }
    if (event.episode.ended_at !== undefined && data.bucket_start < event.episode.ended_at) {
      return finish('stale', undefined, undefined, event.event_id);
    }
    const proposal = await services.judge({ kind: 'new_episode', signal, candidates: [] });
    if (proposal.type === 'refute') return finish('refuted');
    record('identity', 'reopened', `Reopened event ${event.event_id} for the same series.`);
    return finish(
      'reopened',
      mutate(
        {
          ...event,
          ...template,
          status: 'active',
          episode: { id: randomUUID(), started_at: data.bucket_start },
          previous_episodes: closedEpisodes(event),
          members: [member],
        },
        version
      )
    );
  }
  if (identity.reason === 'stale_bucket') return finish('stale');
  if (identity.reason === 'pending_owner' || identity.reason === 'unknown_status') {
    record('identity', 'deferred', `Series owner is unavailable (${identity.reason}).`);
    return finish('deferred', undefined, identity.reason);
  }

  const openEvents = events.filter(isOpen);
  const { nodes, dependencies } = await services.readTopology(signal, openEvents);
  const { candidates } = scoreJoinCandidates({
    signal: toJoinSignal(signal, nodes),
    openEvents: openEvents.map(
      ({ event_id: eventId, episode, created_at: createdAt, members }) => ({
        event_id: eventId,
        created_at: createdAt,
        reopened_at: episode.started_at,
        members: members.map((current) => ({
          ...current,
          source_id: current.source_id ?? '',
          nodes: nodes.get(current.group_hash),
        })),
      })
    ),
    dependencies,
  });
  const join = decideJoin({ candidates, settings: services.joinDecisionSettings });
  const notes = candidates.flatMap(({ reasons }) => reasons).join(' ');
  record('join', join.rule, notes ? `${join.rule}: ${notes}` : join.rule);

  const supporting = data.role === 'supporting';
  const applyJoin = ({ event, version }: EventMutation) =>
    finish(
      supporting ? 'supporting' : 'joined',
      mutate({ ...event, members: [...event.members, member] }, version)
    );
  if (join.decision === 'join') {
    const target = workingSet.get(join.candidate.event_id);
    if (!target) throw new Error(`Missing join target [${join.candidate.event_id}]`);
    return applyJoin(target);
  }
  if (supporting && join.decision === 'new') {
    return finish('unmatched_supporting', undefined, 'no_candidate');
  }
  const proposal = await services.judge({
    kind: join.decision === 'ask' ? 'join' : 'new_event',
    signal,
    candidates: join.decision === 'ask' ? join.candidates : [],
  });
  if (proposal.type === 'refute') return finish('refuted');
  let reason: SignalTriage['outcome_reason'];
  if (proposal.type === 'join') {
    const target = workingSet.get(proposal.eventId);
    if (
      target &&
      isOpen(target.event) &&
      join.decision === 'ask' &&
      join.candidates.some(({ event_id: eventId }) => eventId === proposal.eventId)
    ) {
      return applyJoin(target);
    }
    reason = 'join_target_unavailable';
  }
  if (supporting) return finish('unmatched_supporting', undefined, reason ?? 'no_candidate');
  if (!(await services.canOpen(signal))) {
    record('cap', 'capped', `The daily new-event cap was reached for ${data.strategy}.`);
    return finish('capped', undefined, reason);
  }
  return finish(
    'new_event',
    mutate({
      ...template,
      event_id: randomUUID(),
      space_id: signal.space_id,
      status: 'active',
      created_at: data.bucket_start,
      episode: { id: randomUUID(), started_at: data.bucket_start },
      members: [member],
    }),
    reason
  );
}
