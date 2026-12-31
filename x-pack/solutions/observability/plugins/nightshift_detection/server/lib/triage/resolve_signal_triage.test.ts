/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DETECTION_SIGNAL_SOURCE } from '../../../common/constants';
import type { DetectionSignal } from '../../../common/detection_signal';
import type { TriagerAnswer } from '../../../common/detection_triager_answer';
import { InMemoryActivityLog } from '../../test_utils/in_memory_activity_log';
import { triagerAnswer } from '../../test_utils/triager_fixtures';
import type { CaseEvent } from '../triager_case/triager_case_types';
import { decideSignalTriage } from './decide_signal_triage';
import { createSignalTriageResolver } from './resolve_signal_triage';
import { createCircuitBreaker } from './triager/circuit_breaker';
import { createTriagerBudget, createTriagerSettings } from './triager/triager_policy';
import type { AgentRunOutput, ToolStepSummary } from './triager/types';

const signal: DetectionSignal = {
  source: DETECTION_SIGNAL_SOURCE,
  type: 'signal',
  status: 'breached',
  space_id: 'default',
  group_hash: 'series',
  data: {
    strategy: 'error_rate',
    strategy_version: 1,
    fingerprint: 'checkout',
    entity: { type: 'service', name: 'checkout' },
    bucket_start: 1000,
    bucket_end: 61_000,
    value: 4.2,
    unit: 'percent',
    title: 'Errors up',
    description: 'More errors than usual',
    importance: 60,
    evidence_esql: 'FROM logs-*',
    role: 'primary',
    compare_with_normal: false,
    details: {},
  },
};

const event: CaseEvent = {
  id: 'existing-event',
  status: 'active',
  title: 'Checkout errors',
  summary: 'The service returns errors.',
  members: [],
};
const candidateEvent = {
  event_id: event.id,
  created_at: 0,
  members: [{ source_id: '', entity: signal.data.entity, last_seen: 1000 }],
};
const decisionInput = {
  signal,
  baseline: { history: [], excludeWindows: [], evaluatedMinutes: [] },
  nodes: new Map<string, string[]>(),
  events: [],
  openEvents: [],
};
const caseId = 'reading-1';

function setup({
  mode = 'triager',
  answer = {},
  toolSteps = [],
  newEventId = 'new-event',
}: {
  mode?: 'triager' | 'template';
  answer?: Partial<TriagerAnswer>;
  toolSteps?: ToolStepSummary[];
  newEventId?: string | null;
} = {}) {
  const values = { mode, maxCallsPerRun: 2, maxCallsPerDay: 10, timeoutMs: 1000 };
  const budget = createTriagerBudget({ settings: values, callsToday: 0 });
  const run = jest.fn(async (): Promise<AgentRunOutput> => ({
    status: 'completed',
    answers: {
      answers: [
        {
          ...triagerAnswer({
            verdicts: [{ evidence_id: 'E1', verdict: 'confirms', note: 'Errors increased' }],
            ...answer,
          }),
          detection_id: caseId,
        },
      ],
    },
    toolSteps,
  }));
  const activity = new InMemoryActivityLog();
  const reserveNewEvent = jest.fn(() => newEventId ?? undefined);
  const ensureAgent = jest.fn().mockResolvedValue(undefined);
  const resolveInTick = createSignalTriageResolver('default', {
    triager: { runner: { run }, ensureAgent },
    settings: createTriagerSettings({ ...values, spaceModes: {} }),
    budget,
    breaker: createCircuitBreaker(),
    activity,
    logger: { error: jest.fn() },
    now: () => 0,
  });
  const resolve = (overrides: Partial<Parameters<typeof resolveInTick>[0]> = {}) =>
    resolveInTick({
      signal,
      caseId,
      events: new Map([[event.id, event]]),
      decision: decideSignalTriage(decisionInput),
      reserveNewEvent,
      ...overrides,
    });

  return { resolve, run, reserveNewEvent, ensureAgent, budget, activity };
}

describe('createSignalTriageResolver', () => {
  it('passes through a deterministic decision without using the triager or a cap slot', async () => {
    const { resolve, run, reserveNewEvent } = setup();
    const recovered = { ...signal, status: 'recovered' } satisfies DetectionSignal;
    await expect(
      resolve({
        signal: recovered,
        decision: decideSignalTriage({ ...decisionInput, signal: recovered }),
      })
    ).resolves.toMatchObject({ kind: 'complete', triage: { comparison: 'not_compared' } });
    expect(run).not.toHaveBeenCalled();
    expect(reserveNewEvent).not.toHaveBeenCalled();
  });

  it('passes a pending dismissal through without judging or reserving an event', async () => {
    const { resolve, run, reserveNewEvent } = setup();
    const decision = decideSignalTriage({
      ...decisionInput,
      events: [
        {
          event_id: event.id,
          status: 'inactive',
          created_at: 0,
          members: [{ group_hash: signal.group_hash, last_seen: 1000, value: 1, peak_value: 1 }],
          dismissal: {
            reason: 'known',
            deactivated_at: new Date(signal.data.bucket_start).toISOString(),
            values: { [signal.group_hash]: 1 },
          },
        },
      ],
    });

    await expect(resolve({ decision })).resolves.toMatchObject({
      kind: 'dismissal_pending',
      event: { event_id: event.id },
      values: { [signal.group_hash]: 1 },
    });
    expect(run).not.toHaveBeenCalled();
    expect(reserveNewEvent).not.toHaveBeenCalled();
  });

  it('triages a join against real event IDs without using a cap slot', async () => {
    const { resolve, reserveNewEvent } = setup({ answer: { join_event_id: event.id } });
    const decision = decideSignalTriage({ ...decisionInput, openEvents: [candidateEvent] });
    await expect(resolve({ decision })).resolves.toMatchObject({
      kind: 'complete',
      triage: { outcome: 'joined', event_id: event.id },
    });
    expect(reserveNewEvent).not.toHaveBeenCalled();
  });

  it('lets the triager join an open working-set event that scoring missed', async () => {
    const { resolve, reserveNewEvent } = setup({ answer: { join_event_id: event.id } });
    await expect(resolve()).resolves.toMatchObject({
      kind: 'complete',
      triage: { outcome: 'joined', event_id: event.id },
    });
    expect(reserveNewEvent).not.toHaveBeenCalled();
  });

  it('prepares the agent once while charging each call to the tick budget', async () => {
    const { resolve, ensureAgent, budget } = setup();
    await resolve();
    await resolve();
    const result = await resolve();
    expect(ensureAgent).toHaveBeenCalledTimes(1);
    expect(budget.callsMade).toBe(2);
    expect(result.triagerResult?.reason).toBe('budget');
  });

  it('gives a grounded refutation precedence over a join', async () => {
    const ref = 'E1-pattern#1';
    const { resolve, reserveNewEvent } = setup({
      answer: {
        join_event_id: event.id,
        verdicts: [
          { evidence_id: 'E1', verdict: 'refutes', note: 'Expected traffic', row_refs: [ref] },
        ],
      },
      toolSteps: [{ toolId: 'summarize', caseId, refs: [ref] }],
    });
    const decision = decideSignalTriage({ ...decisionInput, openEvents: [candidateEvent] });
    await expect(resolve({ decision })).resolves.toMatchObject({
      kind: 'complete',
      triage: { outcome: 'refuted' },
    });
    expect(reserveNewEvent).not.toHaveBeenCalled();
  });

  it('uses the template when the proposed join target was outside the case', async () => {
    const { resolve } = setup({ answer: { join_event_id: 'unrelated-event' } });
    const decision = decideSignalTriage({ ...decisionInput, openEvents: [candidateEvent] });
    await expect(resolve({ decision })).resolves.toMatchObject({
      kind: 'complete',
      triage: { outcome: 'new_event', event_id: 'new-event', outcome_reason: 'invalid_answer' },
    });
  });

  it.each(['triager', 'template'] as const)('reopens the prior event in %s mode', async (mode) => {
    const { resolve, run, reserveNewEvent, activity } = setup({ mode });
    const decision = decideSignalTriage({
      ...decisionInput,
      events: [
        {
          event_id: event.id,
          status: 'inactive',
          created_at: 0,
          members: [{ group_hash: signal.group_hash, last_seen: 1000, value: 1, peak_value: 1 }],
        },
      ],
    });
    const result = await resolve({
      decision,
      events: new Map([[event.id, { ...event, status: 'inactive' }]]),
    });
    expect(result).toMatchObject({
      kind: 'complete',
      triage: { outcome: 'reopened', event_id: event.id },
    });
    if (mode === 'triager') {
      expect(run).toHaveBeenCalledWith(
        expect.objectContaining({
          cases: [
            expect.objectContaining({
              triagerCase: expect.objectContaining({
                assigned_event: { event_id: event.id, relationship: 'reopened' },
              }),
            }),
          ],
        })
      );
      expect(result.triagerResult?.answer).toBeDefined();
    } else {
      expect(result.triagerResult?.template?.summary).toContain('Triage reopened the event');
    }
    expect(reserveNewEvent).not.toHaveBeenCalled();
    expect(activity.recorded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ step: 'identity', action: 'reopened', event_id: event.id }),
      ])
    );
  });

  it.each(['triager', 'template'] as const)('caps a new event in %s mode', async (mode) => {
    const { resolve, reserveNewEvent } = setup({ mode, newEventId: null });
    await expect(resolve()).resolves.toMatchObject({
      kind: 'complete',
      triage: { outcome: 'capped', outcome_reason: 'daily_cap' },
    });
    expect(reserveNewEvent).toHaveBeenCalledTimes(1);
  });

  it('keeps the typed template reason when an event can open', async () => {
    const { resolve } = setup({ mode: 'template' });
    await expect(resolve()).resolves.toMatchObject({
      kind: 'complete',
      triage: { outcome: 'new_event', event_id: 'new-event', outcome_reason: 'mode' },
    });
  });

  it('keeps a supporting reading when the triager cannot establish a join', async () => {
    const { resolve, reserveNewEvent } = setup({ mode: 'template' });
    const supporting = {
      ...signal,
      data: { ...signal.data, role: 'supporting' },
    } satisfies DetectionSignal;
    const decision = decideSignalTriage({
      ...decisionInput,
      signal: supporting,
      openEvents: [candidateEvent],
    });
    await expect(resolve({ signal: supporting, decision })).resolves.toMatchObject({
      kind: 'complete',
      triage: { outcome: 'unmatched_supporting', outcome_reason: 'mode' },
    });
    expect(reserveNewEvent).not.toHaveBeenCalled();
  });
});
