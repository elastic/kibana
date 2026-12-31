/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { InMemoryActivityLog } from '../../../test_utils/in_memory_activity_log';
import { triageCandidate, triageCase, triagerAnswer } from '../../../test_utils/triager_fixtures';
import { createCircuitBreaker, CIRCUIT_FAILURE_THRESHOLD } from './circuit_breaker';
import { runTriager } from './run_triager';
import type { RunTriagerDeps, RunTriagerParams } from './run_triager';
import { createTriagerBudget, createTriagerSettings } from './triager_policy';
import type { AgentRunOutput, TriageCandidate, TriageCase, TriagerAgentRunner } from './types';

const SPACE = 'default';

const settingsValues = {
  mode: 'triager',
  maxCallsPerRun: 8,
  maxCallsPerDay: 500,
  timeoutMs: 60_000,
} as const;

const completed = (answers: unknown[], overrides: Partial<AgentRunOutput> = {}): AgentRunOutput =>
  ({
    status: 'completed',
    answers: { answers },
    toolSteps: [],
    instructionsVersion: { effective: 'v1', shipped: 'shipped' },
    ...overrides,
  }) as AgentRunOutput;

const answerFor = (caseId: string, overrides = {}) => ({
  detection_id: caseId,
  ...triagerAnswer(overrides),
});

interface Setup {
  deps: RunTriagerDeps;
  activity: InMemoryActivityLog;
  run: jest.Mock;
  ensureAgent: jest.Mock;
  budget: ReturnType<typeof createTriagerBudget>;
  breaker: ReturnType<typeof createCircuitBreaker>;
}

const setup = ({
  outputs = [],
  mode = 'triager',
  callsToday = 0,
  now = 0,
}: {
  outputs?: Array<AgentRunOutput | Error>;
  mode?: 'triager' | 'template';
  callsToday?: number;
  now?: number;
} = {}): Setup => {
  const values = { ...settingsValues, mode };
  const activity = new InMemoryActivityLog();
  const queue = [...outputs];
  const run = jest.fn(async () => {
    const next = queue.shift();
    if (next instanceof Error) {
      throw next;
    }
    return next ?? ({ status: 'error', message: 'no output queued' } as const);
  });
  const ensureAgent = jest.fn().mockResolvedValue(undefined);
  const budget = createTriagerBudget({ settings: values, callsToday });
  const breaker = createCircuitBreaker();
  const agentRunner: TriagerAgentRunner = { run };
  return {
    activity,
    run,
    ensureAgent,
    budget,
    breaker,
    deps: {
      triager: { runner: agentRunner, ensureAgent },
      settings: createTriagerSettings({ ...values, spaceModes: {} }),
      budget,
      breaker,
      activity,
      logger: { error: jest.fn() },
      now: () => now,
    },
  };
};

const params = (
  batches: TriageCandidate[][],
  overrides: Partial<RunTriagerParams> = {},
  templated: TriageCandidate[] = []
): RunTriagerParams => {
  const cases = new Map<string, TriageCase>(
    [...batches.flat(), ...templated].map((candidate) => [candidate.caseId, triageCase(candidate)])
  );
  return {
    spaceId: SPACE,
    batches,
    templated,
    cases,
    ...overrides,
  };
};

const a = triageCandidate('a', { at: 1 });
const b = triageCandidate('b', { at: 2 });

describe('runTriager', () => {
  it('returns the validated answer of each case of a batch, in order', async () => {
    const { deps, run } = setup({ outputs: [completed([answerFor('b'), answerFor('a')])] });

    const results = await runTriager(params([[a, b]]), deps);

    expect(results.map(({ caseId, reason, template }) => ({ caseId, reason, template }))).toEqual([
      { caseId: 'a', reason: undefined, template: undefined },
      { caseId: 'b', reason: undefined, template: undefined },
    ]);
    expect(results[0].answer?.title).toBe('A title');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('records the answers, the call cost and the instructions version', async () => {
    const { deps, activity } = setup({
      outputs: [
        completed([answerFor('a')], {
          usage: { model: 'm', promptTokens: 10, cachedTokens: 2, completionTokens: 3 },
        }),
      ],
    });

    await runTriager(params([[a]]), deps);

    expect(activity.recorded.map(({ action }) => action)).toEqual(['call', 'answered']);
    expect(activity.recorded[0].cost).toMatchObject({ model: 'm', prompt_tokens: 10 });
    expect(activity.recorded[1].triager).toMatchObject({
      instructions_version: 'v1',
      shipped_instructions_version: 'shipped',
      case_kind: 'new_event',
    });
  });

  it('gives every case the template in template mode and never calls the agent', async () => {
    const { deps, run, ensureAgent } = setup({ mode: 'template' });

    const results = await runTriager(params([[a, b]], {}, [triageCandidate('c')]), deps);

    expect(results.map(({ reason }) => reason)).toEqual(['mode', 'mode', 'mode']);
    expect(results.every(({ template }) => template !== undefined)).toBe(true);
    expect(run).not.toHaveBeenCalled();
    expect(ensureAgent).not.toHaveBeenCalled();
  });

  it('records the cap and fallback when a case exceeds batch capacity', async () => {
    const { deps, activity } = setup({ outputs: [completed([answerFor('a')])] });

    const results = await runTriager(params([[a]], {}, [b]), deps);

    expect(results.map(({ caseId, reason }) => [caseId, reason])).toEqual([
      ['a', undefined],
      ['b', 'budget'],
    ]);
    expect(activity.recorded.slice(-2)).toMatchObject([
      { step: 'cap', action: 'triager_call_cap' },
      { step: 'triager', action: 'template_fallback' },
    ]);
  });

  it('stops asking when the day has no call left and templates the rest with budget', async () => {
    const { deps, run } = setup({ callsToday: 499, outputs: [completed([answerFor('a')])] });

    const results = await runTriager(params([[a], [b]]), deps);

    expect(results.map(({ reason }) => reason)).toEqual([undefined, 'budget']);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('templates a batch with budget when no call fits before the deadline', async () => {
    const { deps, run } = setup({ now: 10_000 });

    const results = await runTriager(params([[a]], { deadline: 20_000 }), deps);

    expect(results[0].reason).toBe('budget');
    expect(run).not.toHaveBeenCalled();
  });

  it('gives a timeout and an error their own reasons, and counts each call', async () => {
    const { deps, budget } = setup({
      outputs: [{ status: 'timeout' }, { status: 'error', message: 'boom' }, new Error('thrown')],
    });
    const c = triageCandidate('c');

    const results = await runTriager(params([[a], [b], [c]]), deps);

    expect(results.map(({ reason }) => reason)).toEqual(['timeout', 'agent_error', 'agent_error']);
    expect(budget.callsMade).toBe(3);
  });

  it('opens the circuit after repeated failures and gives circuit_open without a call', async () => {
    const outputs = Array.from({ length: CIRCUIT_FAILURE_THRESHOLD }, () => ({
      status: 'timeout' as const,
    }));
    const { deps, run } = setup({ outputs });
    const candidates = Array.from({ length: CIRCUIT_FAILURE_THRESHOLD + 1 }, (_, index) =>
      triageCandidate(`c-${index}`)
    );

    const results = await runTriager(params(candidates.map((candidate) => [candidate])), deps);

    expect(results.map(({ reason }) => reason)).toEqual([
      ...Array.from({ length: CIRCUIT_FAILURE_THRESHOLD }, () => 'timeout'),
      'circuit_open',
    ]);
    expect(run).toHaveBeenCalledTimes(CIRCUIT_FAILURE_THRESHOLD);
  });

  it('logs a failed run and keeps the diagnostic out of fallback activity', async () => {
    const { deps, activity } = setup({
      outputs: [{ status: 'error', message: 'internal diagnostic' }],
    });

    const results = await runTriager(params([[a]]), deps);

    expect(deps.logger.error).toHaveBeenCalledWith(expect.stringContaining('internal diagnostic'));
    expect(results[0].reason).toBe('agent_error');
    const fallback = activity.recorded.find(({ action }) => action === 'template_fallback');
    expect(fallback?.message).toContain('Check the Kibana server log.');
    expect(fallback?.message).not.toContain('internal diagnostic');
  });

  it('gives agent_error when the agent cannot be installed', async () => {
    const { deps, ensureAgent, run, activity } = setup();
    ensureAgent.mockRejectedValue(new Error('no agent'));

    const results = await runTriager(params([[a]]), deps);

    expect(results[0].reason).toBe('agent_error');
    expect(activity.recorded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: 'template_fallback',
          message: expect.stringContaining('server log'),
        }),
      ])
    );
    expect(run).not.toHaveBeenCalled();
  });

  it.each(['plan_mismatch', 'unavailable'] as const)(
    'reports withheld evidence and applies the breaker policy for %s',
    async (groundingFailure) => {
      const rejected = Array.from({ length: CIRCUIT_FAILURE_THRESHOLD }, (_, i) =>
        triageCandidate(`x${i}`)
      );
      const { deps, activity } = setup({
        outputs: [
          ...rejected.map(() => ({
            status: 'error' as const,
            groundingFailure,
            message: 'private detail',
          })),
          completed([answerFor('a')]),
        ],
      });

      const results = await runTriager(
        params([...rejected, a].map((candidate) => [candidate])),
        deps
      );

      expect(results[0].reason).toBe('agent_error');
      if (groundingFailure === 'plan_mismatch') {
        expect(results.at(-1)?.answer).toBeDefined();
      } else {
        expect(results.at(-1)?.reason).toBe('circuit_open');
      }
      const fallback = activity.recorded.find((entry) => entry.action === 'template_fallback');
      expect(fallback?.message).toContain('access or plan verification failed');
      expect(fallback?.message).not.toContain('private detail');
    }
  );

  it('gives invalid_answer to a case with no answer or an answer that does not hold', async () => {
    const { deps } = setup({
      outputs: [completed([answerFor('b', { join_event_id: 'a-later-case' })])],
    });

    const results = await runTriager(params([[a, b]]), deps);

    expect(results.map(({ reason }) => reason)).toEqual(['invalid_answer', 'invalid_answer']);
  });

  it('gives invalid_answer to a case that joins a case that got the template', async () => {
    const { deps } = setup({
      outputs: [completed([answerFor('a', { title: '' }), answerFor('b', { join_event_id: 'a' })])],
    });

    const results = await runTriager(params([[a, b]]), deps);

    expect(results.map(({ reason }) => reason)).toEqual(['invalid_answer', 'invalid_answer']);
  });

  it('lets a case join an earlier case that was answered', async () => {
    const { deps } = setup({
      outputs: [completed([answerFor('a'), answerFor('b', { join_event_id: 'a' })])],
    });

    const results = await runTriager(params([[a, b]]), deps);

    expect(results[1].answer?.join_event_id).toBe('a');
  });

  it('preserves a refutation and answers that join earlier cases', async () => {
    const { deps, activity } = setup({
      outputs: [
        completed(
          [
            answerFor('a'),
            answerFor('b', {
              verdicts: [
                {
                  evidence_id: 'E1',
                  verdict: 'refutes',
                  note: 'no failure',
                  row_refs: ['E1-pattern#1'],
                },
              ],
            }),
            answerFor('c', { join_event_id: 'a' }),
            answerFor('d', { join_event_id: 'b' }),
          ],
          { toolSteps: [{ toolId: 't', caseId: 'b', refs: ['E1-pattern#1'] }] }
        ),
      ],
    });
    const c = triageCandidate('c', { at: 3 });
    const d = triageCandidate('d', { at: 4 });

    const base = params([[a, b, c, d]]);
    const cases = new Map(base.cases);
    cases.set('b', triageCase(b, { evidence: [{ id: 'E1' }] }));
    const results = await runTriager({ ...base, cases }, deps);

    expect(
      results.map(({ caseId, reason, answer }) => [caseId, reason, answer?.join_event_id])
    ).toEqual([
      ['a', undefined, undefined],
      ['b', undefined, undefined],
      ['c', undefined, 'a'],
      ['d', 'invalid_answer', undefined],
    ]);
    expect(results[1].answer?.verdicts[0].verdict).toBe('refutes');
    expect(activity.recorded.filter(({ step }) => step === 'cap')).toEqual([]);
  });

  it('records both the attempted call and the template fallback when it times out', async () => {
    const { deps, activity } = setup({ outputs: [{ status: 'timeout' }] });

    await runTriager(params([[a]]), deps);

    expect(activity.recorded).toEqual([
      expect.objectContaining({ step: 'triager', action: 'call', count: 1 }),
      expect.objectContaining({ step: 'triager', action: 'template_fallback' }),
    ]);
    expect(activity.recorded[0].message).toContain('timeout');
  });

  it('does not consume a call if installing the agent leaves too little time', async () => {
    let clock = 0;
    const { deps, ensureAgent, run, budget } = setup();
    ensureAgent.mockImplementation(async () => {
      clock = 1_000;
    });

    const results = await runTriager(params([[a]], { deadline: 60_000 }), {
      ...deps,
      now: () => clock,
    });

    expect(results[0].reason).toBe('budget');
    expect(budget.callsMade).toBe(0);
    expect(run).not.toHaveBeenCalled();
  });

  it('reserves the final slot once when runs share a budget', async () => {
    const { deps, budget } = setup({ callsToday: 499, outputs: [completed([answerFor('a')])] });

    const results = await Promise.all([
      runTriager(params([[a]]), deps),
      runTriager(params([[a]]), deps),
    ]);

    expect(results.map(([result]) => result.reason)).toEqual([undefined, 'budget']);
    expect(budget.callsMade).toBe(1);
  });

  it('drops foreign evidence refs and retains shared logs refs', async () => {
    const c = triageCandidate('c', { at: 3 });
    const ambiguous = 'E1-pattern#1';
    const unique = 'E2-pattern#2';
    const logsRef = 'logs-ffffff#1';
    const { deps } = setup({
      outputs: [
        completed(
          [
            answerFor('a'),
            answerFor('b'),
            answerFor('c', { severity_row_refs: [ambiguous, unique, logsRef] }),
          ],
          {
            toolSteps: [
              { toolId: 't', caseId: 'a', refs: [ambiguous, unique, logsRef] },
              { toolId: 't', caseId: 'b', refs: [ambiguous] },
            ],
          }
        ),
      ],
    });

    const results = await runTriager(params([[a, b, c]]), deps);

    expect(results[2].answer?.severity_row_refs).toEqual([logsRef]);
  });

  it('templates a later batch with budget when the deadline passes between batches', async () => {
    let clock = 0;
    const { deps, run } = setup({ outputs: [completed([answerFor('a')])] });
    run.mockImplementationOnce(async () => {
      clock = 100_000;
      return completed([answerFor('a')]);
    });

    const results = await runTriager(params([[a], [b]], { deadline: 120_000 }), {
      ...deps,
      now: () => clock,
    });

    expect(results.map(({ reason }) => reason)).toEqual([undefined, 'budget']);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('counts a failed agent install toward the circuit', async () => {
    const { deps, ensureAgent, run } = setup();
    ensureAgent.mockRejectedValue(new Error('no agent'));
    const candidates = Array.from({ length: CIRCUIT_FAILURE_THRESHOLD + 1 }, (_, index) =>
      triageCandidate(`c-${index}`)
    );

    const results = await runTriager(params(candidates.map((candidate) => [candidate])), deps);

    expect(results.map(({ reason }) => reason)).toEqual([
      ...Array.from({ length: CIRCUIT_FAILURE_THRESHOLD }, () => 'agent_error'),
      'circuit_open',
    ]);
    expect(run).not.toHaveBeenCalled();
  });

  it('rejects a refutation supported only by another case’s local evidence', async () => {
    const { deps } = setup({
      outputs: [
        completed(
          [
            answerFor('a'),
            answerFor('b', {
              verdicts: [
                {
                  evidence_id: 'E1',
                  verdict: 'refutes',
                  note: 'no failure',
                  row_refs: ['E1-pattern#1'],
                },
              ],
            }),
          ],
          { toolSteps: [{ toolId: 't', caseId: 'a', refs: ['E1-pattern#1'] }] }
        ),
      ],
    });
    const base = params([[a, b]]);
    const cases = new Map(base.cases);
    cases.set('b', triageCase(b, { evidence: [{ id: 'E1' }] }));

    const results = await runTriager({ ...base, cases }, deps);

    expect(results[1].reason).toBe('invalid_answer');
  });

  it.each([
    { ownRefs: [], expectedRef: 'E3-pattern#2' },
    { ownRefs: ['E1-pattern#2'], expectedRef: 'E1-pattern#2' },
  ])('resolves a repeated evidence citation to $expectedRef', async ({ ownRefs, expectedRef }) => {
    const { deps } = setup({
      outputs: [
        completed(
          [
            answerFor('a'),
            answerFor('b', {
              severity_row_refs: ['E1-pattern#2'],
              verdicts: [
                { evidence_id: 'E1', verdict: 'confirms', note: 'signal' },
                { evidence_id: 'E3', verdict: 'confirms', note: 'same evidence' },
              ],
            }),
          ],
          {
            toolSteps: [
              { toolId: 't', caseId: 'a', refs: ['E1-pattern#2'] },
              { toolId: 't', caseId: 'b', refs: ownRefs },
            ],
          }
        ),
      ],
    });
    const base = params([[a, b]]);
    const cases = new Map(base.cases);
    cases.set(
      'b',
      triageCase(b, {
        evidence: [{ id: 'E1' }, { id: 'E3', same_as: { detection_id: 'a', evidence_id: 'E1' } }],
      })
    );

    const results = await runTriager({ ...base, cases }, deps);

    expect(results[1].answer?.severity_row_refs).toEqual([expectedRef]);
  });

  it('throws when a candidate has no case, since that is a caller bug', async () => {
    const { deps } = setup();

    await expect(runTriager({ ...params([[a]]), cases: new Map() }, deps)).rejects.toThrow(
      'no case for candidate a'
    );
  });

  it('accepts an explicit repeated-evidence alias when the bare ref is ambiguous', async () => {
    const { deps } = setup({
      outputs: [
        completed(
          [
            answerFor('a'),
            answerFor('b', {
              verdicts: [
                { evidence_id: 'E1', verdict: 'confirms', note: 'signal' },
                { evidence_id: 'E3', verdict: 'refutes', note: 'note', row_refs: ['E3-pattern#2'] },
              ],
              severity_row_refs: ['E1-pattern#2'],
            }),
          ],
          {
            toolSteps: [
              { toolId: 't', caseId: 'a', refs: ['E1-pattern#2'] },
              { toolId: 't', caseId: 'b', refs: ['E1-pattern#2'] },
            ],
          }
        ),
      ],
    });
    const base = params([[a, b]]);
    const cases = new Map(base.cases);
    cases.set(
      'b',
      triageCase(b, {
        evidence: [{ id: 'E1' }, { id: 'E3', same_as: { detection_id: 'a', evidence_id: 'E1' } }],
      })
    );

    const [, result] = await runTriager({ ...base, cases }, deps);

    expect(result.answer?.verdicts.find(({ evidence_id: id }) => id === 'E3')?.row_refs).toEqual([
      'E3-pattern#2',
    ]);
    expect(result.answer?.severity_row_refs).toEqual(['E1-pattern#2']);
  });

  it.each([
    { target: 'closed-event', expectedJoin: 'closed-event', expectedReason: undefined },
    { target: 'unrelated-event', expectedJoin: undefined, expectedReason: 'invalid_answer' },
  ])(
    'validates a new episode targeting $target',
    async ({ target, expectedJoin, expectedReason }) => {
      const { deps } = setup({ outputs: [completed([answerFor('a', { join_event_id: target })])] });
      const cases = new Map([
        [
          'a',
          triageCase(a, {
            kind: 'new_episode',
            closed_event: { id: 'closed-event', members: [] },
            candidates: [],
          }),
        ],
      ]);

      const [result] = await runTriager(params([[a]], { cases }), deps);

      expect(result.answer?.join_event_id).toBe(expectedJoin);
      expect(result.reason).toBe(expectedReason);
    }
  );
});
