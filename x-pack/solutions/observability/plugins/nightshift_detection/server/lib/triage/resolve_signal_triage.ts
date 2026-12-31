/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DetectionSignal } from '../../../common/detection_signal';
import type { TriagerResult } from '../../../common/detection_triage';
import { buildCase } from '../triager_case/build_case';
import { TRIAGER_CASE_SETTINGS, SIGNAL_EVIDENCE_ID } from '../triager_case/constants';
import type {
  BuildCaseParams,
  CaseCandidate,
  CaseEvent,
  TriagerCase,
} from '../triager_case/triager_case_types';
import type { decideSignalTriage } from './decide_signal_triage';
import { runTriager, type RunTriagerDeps, type RunTriagerParams } from './triager/run_triager';
import type { TriageCase } from './triager/types';

type SignalTriageDecision = ReturnType<typeof decideSignalTriage>;
type Complete = Extract<SignalTriageDecision, { kind: 'complete' }>;
type Skip = Extract<SignalTriageDecision, { kind: 'skip' }>;
type DismissalPending = Extract<SignalTriageDecision, { kind: 'dismissal_pending' }>;
type TriagerRequest = Exclude<SignalTriageDecision, Complete | Skip | DismissalPending>;

type ResolvedSignalTriage = (Complete | Skip | DismissalPending) & {
  triagerResult?: TriagerResult;
};

interface ResolveSignalTriageParams {
  signal: DetectionSignal;
  decision: SignalTriageDecision;
  caseId: string;
  events: ReadonlyMap<string, CaseEvent>;
  /** Returns a new event ID only when the strategy has a slot left. The caller owns run accounting. */
  reserveNewEvent: () => string | undefined;
  deadline?: number;
  timeoutPolicy?: RunTriagerParams['timeoutPolicy'];
}

function buildCaseInput(
  signal: DetectionSignal,
  decision: TriagerRequest,
  events: ReadonlyMap<string, CaseEvent>
): BuildCaseParams {
  const getEvent = (id: string): CaseEvent => {
    const event = events.get(id);
    if (!event || event.id !== id) {
      throw new Error(`Missing triage event [${id}]`);
    }
    return event;
  };

  if (decision.kind === 'new_episode') {
    return { kind: 'new_episode', signal, event: getEvent(decision.event.event_id) };
  }
  if (decision.kind === 'join' && decision.join.decision === 'join') {
    const { event_id: eventId, ...candidate } = decision.join.candidate;
    return { kind: 'join', signal, candidates: [{ ...candidate, event: getEvent(eventId) }] };
  }

  const ask =
    decision.kind === 'join' && decision.join.decision === 'ask' ? decision.join : undefined;
  const ranked = ask?.candidates ?? [];
  const omitted = ask?.omitted ?? 0;
  const rankedIds = new Set(ranked.map(({ event_id: id }) => id));
  // The working set supplies open events in priority order. Leave one place for an event the scan missed.
  const extra = Array.from(events.values()).find(
    ({ id, status }) => !rankedIds.has(id) && (status === 'active' || status === 'recovering')
  );
  const limit = TRIAGER_CASE_SETTINGS.max_candidates - (extra ? 1 : 0);
  const candidates: CaseCandidate[] = ranked
    .slice(0, limit)
    .map(({ event_id: eventId, ...candidate }) => ({ ...candidate, event: getEvent(eventId) }));
  if (extra) {
    candidates.push({
      event: extra,
      relation: 'working_set',
      reasons: ['An open event offered for investigation without a ranked relation.'],
    });
  }
  if (candidates.length === 0) {
    return { kind: 'new_event', signal };
  }
  return {
    kind: 'join',
    signal,
    candidates,
    omittedCandidates: omitted + Math.max(0, ranked.length - limit),
  };
}

/** Resolves one reading so the caller can apply its outcome before judging the next. */
async function resolveSignalTriage(
  {
    signal,
    decision,
    caseId,
    events,
    reserveNewEvent,
    deadline,
    timeoutPolicy,
  }: ResolveSignalTriageParams,
  deps: RunTriagerDeps
): Promise<ResolvedSignalTriage> {
  const { baseline, activity } = decision;
  activity.forEach((entry) => deps.activity.record(entry, { caseId }));
  if (
    decision.kind === 'complete' ||
    decision.kind === 'skip' ||
    decision.kind === 'dismissal_pending'
  ) {
    return decision;
  }

  const { group_hash: groupHash, space_id: spaceId, data } = signal;
  const candidate = {
    caseId,
    groupHash,
    strategyId: data.strategy,
    queue: data.source_id ?? data.strategy,
    at: data.bucket_start,
  };
  let assignedEvent: TriagerCase['assigned_event'];
  if (decision.kind === 'new_episode') {
    assignedEvent = { event_id: decision.event.event_id, relationship: 'reopened' };
  } else if (decision.kind === 'join' && decision.join.decision === 'join') {
    assignedEvent = { event_id: decision.join.candidate.event_id, relationship: 'joined' };
  }
  const { case: triagerCase } = buildCase(buildCaseInput(signal, decision, events));
  const triageCase: TriageCase = {
    candidate,
    baseline,
    triagerCase: assignedEvent ? { ...triagerCase, assigned_event: assignedEvent } : triagerCase,
  };
  // Each case uses the working set left by the preceding signal, so batch supersession does not apply.
  const [triagerResult] = await runTriager(
    {
      spaceId,
      batches: [[candidate]],
      templated: [],
      cases: new Map([[caseId, triageCase]]),
      deadline,
      timeoutPolicy,
    },
    deps
  );
  if (!triagerResult) {
    throw new Error(`Missing triager result for [${caseId}]`);
  }

  const { answer, reason } = triagerResult;
  const context = { baseline, activity, triagerResult };
  const complete = (
    outcome: NonNullable<Complete['triage']['outcome']>,
    eventId?: string
  ): ResolvedSignalTriage => ({
    ...context,
    kind: 'complete',
    triage: {
      comparison: baseline.comparison,
      outcome,
      ...(eventId !== undefined && { event_id: eventId }),
      ...(reason !== undefined && { outcome_reason: reason }),
    },
  });
  if (
    answer?.verdicts.some(
      ({ evidence_id: id, verdict }) => id === SIGNAL_EVIDENCE_ID && verdict === 'refutes'
    )
  ) {
    return complete('refuted');
  }
  if (assignedEvent?.relationship === 'reopened') {
    const { event_id: eventId } = assignedEvent;
    deps.activity.record(
      {
        step: 'identity',
        action: 'reopened',
        message: `Reopened event ${eventId} for the same series.`,
        strategy: data.strategy,
        signal_group_hash: groupHash,
        event_id: eventId,
      },
      { caseId }
    );
    return complete('reopened', eventId);
  }

  const supporting = data.role === 'supporting';
  const target = assignedEvent?.event_id ?? answer?.join_event_id;
  if (target !== undefined) {
    return complete(supporting ? 'supporting' : 'joined', target);
  }
  if (supporting) {
    return complete('unmatched_supporting');
  }

  const eventId = reserveNewEvent();
  if (eventId !== undefined) {
    return complete('new_event', eventId);
  }
  deps.activity.record(
    {
      step: 'cap',
      action: 'new_event_cap',
      message: `The daily new-event cap was reached for ${data.strategy}.`,
      strategy: data.strategy,
      signal_group_hash: groupHash,
    },
    { caseId, reason: 'daily_cap' }
  );
  return {
    ...context,
    kind: 'complete',
    triage: { comparison: baseline.comparison, outcome: 'capped', outcome_reason: 'daily_cap' },
  };
}

/** Shares successful agent preparation and the supplied budget across readings in one space tick. */
export function createSignalTriageResolver(
  spaceId: string,
  deps: RunTriagerDeps
): (params: ResolveSignalTriageParams) => Promise<ResolvedSignalTriage> {
  const { triager } = deps;
  let preparation: Promise<void> | undefined;
  const tickDeps = triager
    ? {
        ...deps,
        triager: {
          ...triager,
          ensureAgent: () => {
            preparation ??= triager.ensureAgent(spaceId).catch((error) => {
              preparation = undefined;
              throw error;
            });
            return preparation;
          },
        },
      }
    : deps;
  return async (params) => {
    if (params.signal.space_id !== spaceId) {
      throw new Error('Triage signal belongs to another space');
    }
    return resolveSignalTriage(params, tickDeps);
  };
}
