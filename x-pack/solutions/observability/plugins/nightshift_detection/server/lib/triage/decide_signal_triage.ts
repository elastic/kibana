/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActivityRecord } from '../../../common/activity';
import type { BaselineComparisonResult } from '../../../common/baseline_comparison';
import type { DetectionSignal } from '../../../common/detection_signal';
import type { IdentityDismissal, IdentityEvent, MemberPatch } from '../../../common/identity';
import type { JoinDependencies, JoinEvent } from '../../../common/join_candidates';
import type { JoinDecision, JoinDecisionSettings } from '../../../common/join_decision';
import type { SignalTriage } from '../../../common/signal_triage';
import { compareWithNormal } from './baseline/compare_with_normal';
import { BASELINE_SETTINGS } from './baseline/constants';
import { resolveIdentity } from './identity/resolve_identity';
import { decideJoin } from './joins/decide_join';
import type { NodesByGroup } from './joins/resolve_nodes';
import { scoreJoinCandidates } from './joins/score_join_candidates';
import { toJoinSignal } from './joins/to_join_inputs';
import { needsTriage } from './triager/plan_triage';

interface TriageDecisionContext {
  baseline: BaselineComparisonResult;
  activity: ActivityRecord[];
}

type SignalTriageDecision = TriageDecisionContext &
  (
    | { kind: 'complete'; triage: SignalTriage; memberPatch?: MemberPatch }
    | { kind: 'skip'; reason: 'stale_bucket' | 'invalid_reading' }
    | { kind: 'dismissal_pending'; event: IdentityEvent; values: IdentityDismissal['values'] }
    | { kind: 'new_event' }
    | { kind: 'new_episode'; event: IdentityEvent }
    | { kind: 'join'; join: Exclude<JoinDecision, { decision: 'new' }> }
  );

interface DecideSignalTriageParams {
  signal: DetectionSignal;
  baseline: Omit<Parameters<typeof compareWithNormal>[0], 'signal' | 'settings'>;
  events: readonly IdentityEvent[];
  openEvents: readonly JoinEvent[];
  nodes: NodesByGroup;
  dependencies?: JoinDependencies;
  joinSettings?: JoinDecisionSettings;
}

/** Resolves deterministic outcomes and hands off decisions that need dismissal policy or a triager. */
export function decideSignalTriage({
  signal,
  baseline: baselineInputs,
  events,
  openEvents,
  nodes,
  dependencies,
  joinSettings,
}: DecideSignalTriageParams): SignalTriageDecision {
  const { status, data, group_hash: groupHash } = signal;
  const baseline = compareWithNormal({
    ...baselineInputs,
    signal: { ...data, status },
    settings: BASELINE_SETTINGS,
  });
  const { comparison, threshold } = baseline;
  const activity: ActivityRecord[] = [];
  const context = { baseline, activity };
  const complete = (
    triage: Omit<SignalTriage, 'comparison'>,
    memberPatch?: MemberPatch
  ): SignalTriageDecision => ({
    ...context,
    kind: 'complete',
    triage: { comparison, ...triage },
    ...(memberPatch && { memberPatch }),
  });
  if (status !== 'breached') {
    return complete({});
  }

  activity.push({
    step: 'compare',
    action: comparison,
    message: baseline.reason,
    strategy: data.strategy,
    signal_group_hash: groupHash,
  });
  if (comparison === 'within_normal') {
    return complete({ outcome: comparison });
  }

  const identity = resolveIdentity({ signal, events, threshold });
  if (identity.outcome === 'continue') {
    activity.push(identity.activity);
    return complete({ outcome: 'continued', event_id: identity.event.event_id }, identity.patch);
  }
  if (comparison === 'warming_up') {
    return complete({ outcome: comparison });
  }
  if (identity.outcome === 'new_episode') {
    if (identity.held) {
      return {
        ...context,
        kind: 'dismissal_pending',
        event: identity.event,
        values: identity.values,
      };
    }
    return { ...context, kind: 'new_episode', event: identity.event };
  }
  if (identity.reason === 'stale_bucket') {
    return { ...context, kind: 'skip', reason: identity.reason };
  }
  if (identity.reason === 'not_breached') {
    return { ...context, kind: 'skip', reason: 'invalid_reading' };
  }
  if (identity.reason === 'pending_owner' || identity.reason === 'unknown_status') {
    return complete({ outcome: 'deferred', outcome_reason: identity.reason });
  }

  const { candidates } = scoreJoinCandidates({
    signal: toJoinSignal(signal, nodes),
    openEvents,
    dependencies,
  });
  const join = decideJoin({ candidates, settings: joinSettings });
  activity.push({
    step: 'join',
    action: join.rule,
    message: [join.rule, ...candidates.flatMap(({ reasons }) => reasons)].join(' '),
    strategy: data.strategy,
    signal_group_hash: groupHash,
  });

  const supporting = data.role === 'supporting';
  if (join.decision === 'new') {
    return supporting
      ? complete({ outcome: 'unmatched_supporting' })
      : { ...context, kind: 'new_event' };
  }
  if (join.decision === 'ask') {
    return { ...context, kind: 'join', join };
  }

  const eventId = join.candidate.event_id;
  const services = openEvents
    .find(({ event_id: id }) => id === eventId)
    ?.members.filter(({ entity }) => entity.type === 'service')
    .map(({ entity }) => entity.name);
  const service = data.entity.type === 'service' ? data.entity.name : undefined;
  if (
    needsTriage({
      kind: 'join',
      decision: join.decision,
      event: { services: services ?? [] },
      signal: { service },
    })
  ) {
    return { ...context, kind: 'join', join };
  }

  return complete({ outcome: supporting ? 'supporting' : 'joined', event_id: eventId });
}
