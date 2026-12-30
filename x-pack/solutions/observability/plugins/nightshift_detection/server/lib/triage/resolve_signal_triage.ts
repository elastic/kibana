/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DetectionSignal } from '../../../common/detection_signal';
import type { TriagerResult } from '../../../common/detection_triage';
import { buildCase } from '../judge_case/build_case';
import { SIGNAL_EVIDENCE_ID } from '../judge_case/constants';
import type { BuildCaseParams, CaseEvent } from '../judge_case/judge_case_types';
import type { decideSignalTriage } from './decide_signal_triage';
import { runTriager, type RunTriagerDeps } from './triager/run_triager';
import type { TriageCase } from './triager/types';

type SignalTriageDecision = ReturnType<typeof decideSignalTriage>;
type Complete = Extract<SignalTriageDecision, { kind: 'complete' }>;
type Skip = Extract<SignalTriageDecision, { kind: 'skip' }>;
type JudgeRequest = Exclude<SignalTriageDecision, Complete | Skip>;

type ResolvedSignalTriage = (Complete | Skip) & {
  judgeResult?: TriagerResult;
};

interface ResolveSignalTriageParams {
  signal: DetectionSignal;
  decision: SignalTriageDecision;
  caseId: string;
  events: ReadonlyMap<string, CaseEvent>;
  /** Returns a new event ID only when the strategy has a slot left. The caller owns run accounting. */
  reserveNewEvent: () => string | undefined;
  deadline?: number;
}

function buildCaseInput(
  signal: DetectionSignal,
  decision: JudgeRequest,
  events: ReadonlyMap<string, CaseEvent>
): BuildCaseParams {
  const getEvent = (id: string): CaseEvent => {
    const event = events.get(id);
    if (!event || event.id !== id) {
      throw new Error(`Missing triage event [${id}]`);
    }
    return event;
  };

  switch (decision.kind) {
    case 'new_event':
      return { kind: 'new_event', signal };
    case 'new_episode':
      return { kind: 'new_episode', signal, event: getEvent(decision.event.event_id) };
    case 'join': {
      const { join } = decision;
      const candidates = join.decision === 'join' ? [join.candidate] : join.candidates;
      return {
        kind: 'join',
        signal,
        candidates: candidates.map(({ event_id: eventId, ...candidate }) => ({
          ...candidate,
          event: getEvent(eventId),
        })),
        omittedCandidates: join.decision === 'ask' ? join.omitted : undefined,
      };
    }
  }
}

/** Resolves one reading so the caller can apply its outcome before judging the next. */
export async function resolveSignalTriage(
  { signal, decision, caseId, events, reserveNewEvent, deadline }: ResolveSignalTriageParams,
  deps: RunTriagerDeps
): Promise<ResolvedSignalTriage> {
  const { baseline, activity } = decision;
  activity.forEach((entry) => deps.activity.record(entry, { caseId }));
  if (decision.kind === 'complete' || decision.kind === 'skip') {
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
  const triageCase: TriageCase = {
    candidate,
    baseline,
    judgeCase: buildCase(buildCaseInput(signal, decision, events)).case,
  };
  // Each case uses the working set left by the preceding signal, so batch supersession does not apply.
  const [judgeResult] = await runTriager(
    {
      spaceId,
      batches: [[candidate]],
      templated: [],
      cases: new Map([[caseId, triageCase]]),
      deadline,
    },
    deps
  );
  if (!judgeResult) {
    throw new Error(`Missing triager result for [${caseId}]`);
  }

  const { answer, reason } = judgeResult;
  const context = { baseline, activity, judgeResult };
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
  if (decision.kind === 'new_episode') {
    return complete('reopened', decision.event.event_id);
  }

  const supporting = data.role === 'supporting';
  if (decision.kind === 'join') {
    const { join } = decision;
    const target = join.decision === 'join' ? join.candidate.event_id : answer?.join_event_id;
    if (target !== undefined) {
      return complete(supporting ? 'supporting' : 'joined', target);
    }
  }
  if (supporting) {
    return { ...context, kind: 'skip', reason: 'unmatched_supporting' };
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
