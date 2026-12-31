/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TRIAGER_BATCH_MAX } from '../../../../common/detection_triager_answer';
import type { JoinDecision } from '../../../../common/join_decision';
import type { TriagerCase } from '../../triager_case/triager_case_types';
import type { TriageBatch, TriageCandidate } from './types';

/** Oldest first; equal times break by `caseId`, so the order never depends on input order. */
const compareOldestFirst = (a: TriageCandidate, b: TriageCandidate): number => {
  if (a.at !== b.at) {
    return a.at - b.at;
  }
  if (a.caseId === b.caseId) {
    return 0;
  }
  return a.caseId < b.caseId ? -1 : 1;
};

export interface GetCapacityParams {
  /** `TriagerBudget.remaining()`: the one place that combines the run and the day limits. */
  callsLeft: number;
  /** When the run must be done, in epoch milliseconds; absent means no time limit. */
  deadline?: number;
  now: number;
  timeoutMs: number;
}

export interface PlanBatchesParams {
  candidates: readonly TriageCandidate[];
  /** How many candidates the run can send; see `getCapacity`. */
  capacity: number;
  /** The queue served last in the previous run; the round robin starts after it. */
  cursor?: string;
}

export interface PlannedBatches {
  /** The chosen candidates, oldest first, in chunks of `TRIAGER_BATCH_MAX`. */
  batches: TriageBatch[];
  /** The candidates beyond capacity, for the template with reason `budget`. */
  templated: TriageCandidate[];
  /** Older candidates of a series whose latest candidate is planned; they are not triaged. */
  superseded: TriageCandidate[];
  /** The queue served last in this run. */
  cursor?: string;
}

/**
 * How many candidates a run can send: the smaller of the calls left and the calls that fit before
 * the deadline, times the batch size.
 */
export const getCapacity = ({ callsLeft, deadline, now, timeoutMs }: GetCapacityParams): number => {
  const callsBeforeDeadline =
    deadline === undefined ? Infinity : Math.floor((deadline - now) / timeoutMs);
  const calls = Math.floor(Math.min(callsLeft, callsBeforeDeadline));
  return Math.max(0, calls) * TRIAGER_BATCH_MAX;
};

/**
 * Picks the candidates a run sends, fairly. One candidate per series (`strategyId` and `groupHash`),
 * the latest by `at`, then `caseId`; the older ones go to `superseded`. Queues by `queue`, oldest
 * first within a queue, cycled in sorted queue order. Round robin across queues fills the capacity,
 * so a loud source cannot take every slot. The chosen set is sorted oldest first and chunked,
 * because a case may join only an earlier case of its batch. Every candidate ends up in exactly one
 * of `batches`, `templated` and `superseded`.
 */
export const planBatches = ({
  candidates,
  capacity,
  cursor,
}: PlanBatchesParams): PlannedBatches => {
  const latestBySeries = new Map<string, TriageCandidate>();
  const superseded: TriageCandidate[] = [];
  for (const candidate of candidates) {
    const key = `${candidate.strategyId}\u0000${candidate.groupHash}`;
    const kept = latestBySeries.get(key);
    if (kept === undefined) {
      latestBySeries.set(key, candidate);
    } else if (compareOldestFirst(kept, candidate) < 0) {
      superseded.push(kept);
      latestBySeries.set(key, candidate);
    } else {
      superseded.push(candidate);
    }
  }

  const queues = new Map<string, TriageCandidate[]>();
  for (const candidate of [...latestBySeries.values()].sort(compareOldestFirst)) {
    queues.set(candidate.queue, [...(queues.get(candidate.queue) ?? []), candidate]);
  }

  const names = [...queues.keys()].sort();
  const firstAfterCursor = cursor === undefined ? -1 : names.findIndex((name) => name > cursor);
  const order =
    firstAfterCursor < 0
      ? names
      : [...names.slice(firstAfterCursor), ...names.slice(0, firstAfterCursor)];
  const slots = Math.max(0, Math.floor(capacity));
  const chosen: TriageCandidate[] = [];
  let lastServed = cursor;
  let served = true;
  while (served && chosen.length < slots) {
    served = false;
    for (const name of order) {
      const next = queues.get(name)?.shift();
      if (next === undefined) {
        continue;
      }
      chosen.push(next);
      lastServed = name;
      served = true;
      if (chosen.length === slots) {
        break;
      }
    }
  }

  const templated = [...queues.values()].flat().sort(compareOldestFirst);
  chosen.sort(compareOldestFirst);
  const batches: TriageBatch[] = [];
  for (let index = 0; index < chosen.length; index += TRIAGER_BATCH_MAX) {
    batches.push(chosen.slice(index, index + TRIAGER_BATCH_MAX));
  }
  return { batches, templated, superseded, cursor: lastServed };
};

/** What happened to the signal: a case kind, or `continued` for a signal of a series with an open event. */
export type TriageTrigger = TriagerCase['kind'] | 'continued';

export interface NeedsTriageInput {
  kind: TriageTrigger;
  /** The join decision, for a signal that looked for an event to join. */
  decision?: JoinDecision['decision'];
  /** The event the signal joins, with the services its members cover. */
  event?: { services: readonly string[] };
  signal: { service?: string };
}

/**
 * Whether the triager is asked: for a new event, a new episode, an uncertain join, or a confident
 * join that adds a service to its event. A continued signal, or a confident join on a service the
 * event already has, costs no call.
 */
export const needsTriage = ({ kind, decision, event, signal }: NeedsTriageInput): boolean => {
  if (kind === 'continued') {
    return false;
  }
  if (kind !== 'join' || decision !== 'join') {
    return true;
  }
  const { service } = signal;
  return Boolean(service && event && !event.services.includes(service));
};
