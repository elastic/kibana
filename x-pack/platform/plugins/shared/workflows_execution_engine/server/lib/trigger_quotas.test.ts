/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { ExecutionStatus } from '@kbn/workflows';
import { getTriggerQuotaUsage, TriggerQuotaAdmission } from './trigger_quotas';

type Run = Parameters<TriggerQuotaAdmission['applyTriggerQuotas']>[1][number];
const quota = { max: 1, window: '1d' };
const alerts = { ...quota, key: 'alerts', condition: 'event.alert.status: "active"' };
const definition = {
  settings: { timezone: 'America/New_York' },
  triggers: [
    { type: 'alerting.v1.alertStatusChanged', quota: alerts },
    { type: 'alerting.alertStatusChanged', quota: alerts },
    { type: 'manual', quota },
  ],
};
const run = (overrides: Partial<Run> = {}): Run => ({
  id: 'run',
  spaceId: 'prod',
  workflowId: 'checkout',
  workflowUid: 'original',
  workflowDefinition: definition,
  triggeredBy: 'manual',
  status: ExecutionStatus.PENDING,
  createdAt: '2026-03-08T07:00:00.000Z',
  ...overrides,
});

describe('trigger quota admission', () => {
  const countQuotaUsage = jest.fn();
  const repository = { countQuotaUsage };
  const logger = loggerMock.create();
  let quotas: TriggerQuotaAdmission;
  beforeEach(() => {
    countQuotaUsage.mockReset();
    logger.warn.mockClear();
    quotas = new TriggerQuotaAdmission(logger);
  });

  it('charges only active alerts across both alert sources and lets recoveries through at the limit', async () => {
    const event = (triggeredBy: string, status: string) =>
      run({
        triggeredBy,
        metadata: { eventTriggerId: triggeredBy },
        context: { event: { alert: { status } } },
      });
    const classic = event('alerting.v1.alertStatusChanged', 'active');
    const universal = event('alerting.alertStatusChanged', 'active');
    const recovery = event('alerting.v1.alertStatusChanged', 'recovered');
    countQuotaUsage.mockResolvedValue([0]);
    await quotas.applyTriggerQuotas(repository, [classic, universal, recovery]);
    expect(countQuotaUsage).toHaveBeenCalledWith([
      expect.objectContaining({
        key: 'alerts',
        start: '2026-03-08T00:00:00.000Z',
        resetsAt: '2026-03-09T00:00:00.000Z',
      }),
    ]);
    expect(classic.quotaKey).toBe('alerts');
    expect(universal.status).toBe(ExecutionStatus.SKIPPED);
    expect(universal.cancellationReason).toBe(
      'Trigger quota reached (max 1 per 1d, key "alerts"). Resets at 2026-03-09T00:00:00.000Z.'
    );
    expect(universal.quotaKey).toBeUndefined();
    expect(recovery.status).toBe(ExecutionStatus.PENDING);
    expect(recovery.quotaKey).toBeUndefined();
  });

  it('admits only 20 of 200 simultaneous alerts on one node without a lock', async () => {
    const triggeredBy = 'alerting.alertStatusChanged';
    const runs = Array.from({ length: 200 }, (_, index) =>
      run({
        id: `run-${index}`,
        concurrencyGroupKey: `alert-${index}`,
        triggeredBy,
        metadata: { eventTriggerId: triggeredBy },
        context: { event: { alert: { status: 'active' } } },
        workflowDefinition: { triggers: [{ type: triggeredBy, quota: { ...alerts, max: 20 } }] },
      })
    );
    // Writes land after admission, so a count can miss them or see them twice.
    const saved: Run[] = [];
    countQuotaUsage.mockImplementation(async ([{ excludeIds = [] }]) => [
      saved.filter(({ id, quotaKey }) => quotaKey && !excludeIds.includes(id)).length,
    ]);
    await Promise.all(
      runs.map((item) =>
        quotas.withExecutionAdmission(repository, item, async () => {
          saved.push(item);
        })
      )
    );
    expect(saved).toHaveLength(200);
    expect(saved.filter((item) => item.quotaKey === 'alerts')).toHaveLength(20);
    expect(saved.filter((item) => item.status === ExecutionStatus.SKIPPED)).toHaveLength(180);
  });

  it('stops counting its own admissions locally 10 seconds after the write', async () => {
    jest.useFakeTimers({ now: new Date('2026-03-08T07:00:00.000Z') });
    try {
      countQuotaUsage.mockResolvedValue([0]);
      const [first, second] = [run({ id: 'first' }), run({ id: 'second' })];
      await quotas.applyTriggerQuotas(repository, [first]);
      await quotas.persist([first], async () => undefined);
      await quotas.applyTriggerQuotas(repository, [second]);
      // This node already filled the quota, so it needs no second search.
      expect(countQuotaUsage).toHaveBeenCalledTimes(1);
      expect(first.quotaKey).toBe('manual');
      expect(second.status).toBe(ExecutionStatus.SKIPPED);

      jest.advanceTimersByTime(10_000);
      const third = run({ id: 'third' });
      await quotas.applyTriggerQuotas(repository, [third]);
      expect(countQuotaUsage).toHaveBeenLastCalledWith([
        expect.objectContaining({ excludeIds: [] }),
      ]);
      expect(third.quotaKey).toBe('manual');
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps counting a run while a slow write retries', async () => {
    jest.useFakeTimers({ now: new Date('2026-03-08T07:00:00.000Z') });
    try {
      countQuotaUsage.mockResolvedValue([0]);
      const [first, second, third] = ['first', 'second', 'third'].map((id) => run({ id }));
      const slowWrite = quotas.withExecutionAdmission(
        repository,
        first,
        () => new Promise<void>((resolve) => setTimeout(resolve, 15_000))
      );
      await jest.advanceTimersByTimeAsync(12_000);
      await quotas.withExecutionAdmission(repository, second, async () => {});
      expect(second.status).toBe(ExecutionStatus.SKIPPED);

      await jest.advanceTimersByTimeAsync(3_000);
      await slowWrite;
      await jest.advanceTimersByTimeAsync(10_000);
      await quotas.withExecutionAdmission(repository, third, async () => {});
      expect(first.quotaKey).toBe('manual');
      expect(third.quotaKey).toBe('manual');
    } finally {
      jest.useRealTimers();
    }
  });

  it('forgets a run that Elasticsearch rejected but keeps one whose write threw', async () => {
    countQuotaUsage.mockResolvedValue([0]);
    const [rejected, thrown, next] = ['rejected', 'thrown', 'next'].map((id) => run({ id }));
    await quotas.applyTriggerQuotas(repository, [rejected]);
    await quotas.persist(
      [rejected],
      async () => [{ id: 'rejected', error: 'mapper_parsing_exception' }],
      (results) => results.map(({ id }) => id)
    );

    await quotas.applyTriggerQuotas(repository, [thrown]);
    expect(thrown.quotaKey).toBe('manual');
    await expect(
      quotas.persist([thrown], async () => {
        throw new Error('Request timed out');
      })
    ).rejects.toThrow('Request timed out');

    await quotas.applyTriggerQuotas(repository, [next]);
    expect(next.status).toBe(ExecutionStatus.SKIPPED);
  });

  it('stops counting a run that concurrency skipped before the write', async () => {
    countQuotaUsage.mockResolvedValue([0]);
    const dropped = run({ id: 'dropped', concurrencyGroupKey: 'host-a' });
    const next = run({ id: 'next', concurrencyGroupKey: 'host-b' });
    await quotas.withExecutionAdmission(repository, dropped, async () => {
      expect(dropped.quotaKey).toBe('manual');
      dropped.status = ExecutionStatus.SKIPPED;
    });

    await quotas.withExecutionAdmission(repository, next, async () => {});
    expect(next.status).toBe(ExecutionStatus.PENDING);
    expect(next.quotaKey).toBe('manual');
  });

  it('counts a run whose stored condition is broken, so it cannot bypass the quota', async () => {
    const [first, second] = ['first', 'second'].map((id) =>
      run({
        id,
        triggeredBy: 'alerting.alertStatusChanged',
        metadata: { eventTriggerId: 'alerting.alertStatusChanged' },
        workflowDefinition: {
          triggers: [
            {
              type: 'alerting.alertStatusChanged',
              quota: { ...quota, condition: 'event.status: (' },
            },
          ],
        },
      })
    );
    countQuotaUsage.mockResolvedValue([0]);
    await quotas.applyTriggerQuotas(repository, [first, second]);
    expect(first.quotaKey).toBe('alerting.alertStatusChanged');
    expect(second.status).toBe(ExecutionStatus.SKIPPED);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Could not evaluate the quota condition of workflow checkout')
    );
  });

  it('starts runs when the usage search fails but still applies its own count', async () => {
    countQuotaUsage.mockRejectedValue(new Error('search_phase_execution_exception'));
    const [first, second] = [run({ id: 'first' }), run({ id: 'second' })];
    await quotas.applyTriggerQuotas(repository, [first, second]);
    expect(first.quotaKey).toBe('manual');
    expect(second.status).toBe(ExecutionStatus.SKIPPED);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringMatching(/workflows \[checkout\].*search_phase_execution_exception/)
    );
  });

  it('counts the runs that this node admitted while a slow search was open', async () => {
    let finishSearch: (counts: number[]) => void = () => {};
    countQuotaUsage
      .mockImplementationOnce(() => new Promise((resolve) => (finishSearch = resolve)))
      .mockResolvedValueOnce([0]);
    const [slow, fast] = [run({ id: 'slow' }), run({ id: 'fast' })];
    const slowAdmission = quotas.applyTriggerQuotas(repository, [slow]);
    await quotas.applyTriggerQuotas(repository, [fast]);
    finishSearch([0]);
    await slowAdmission;
    expect(fast.quotaKey).toBe('manual');
    expect(slow.status).toBe(ExecutionStatus.SKIPPED);
  });

  it('does not count a run twice when a slow search already found it', async () => {
    const manual = { triggers: [{ type: 'manual' as const, quota: { ...quota, max: 2 } }] };
    let finishSearch: (counts: number[]) => void = () => {};
    countQuotaUsage
      .mockImplementationOnce(() => new Promise((resolve) => (finishSearch = resolve)))
      .mockResolvedValue([0]);
    const [slow, fast, next] = ['slow', 'fast', 'next'].map((id) =>
      run({ id, workflowDefinition: manual })
    );
    const slowAdmission = quotas.applyTriggerQuotas(repository, [slow]);
    await quotas.applyTriggerQuotas(repository, [fast]);
    // `fast` was saved in time for the slow search to find it.
    finishSearch([1]);
    await slowAdmission;
    expect(countQuotaUsage).toHaveBeenLastCalledWith([
      expect.objectContaining({ excludeIds: ['fast'] }),
    ]);
    expect(fast.quotaKey).toBe('manual');
    expect(slow.quotaKey).toBe('manual');

    await quotas.applyTriggerQuotas(repository, [next]);
    expect(next.status).toBe(ExecutionStatus.SKIPPED);
  });

  it('uses the exact connector before the wildcard for repeated trigger types', async () => {
    const triggeredBy = 'slack.message';
    const runs = ['team', 'other'].map((connectorId) =>
      run({
        triggeredBy,
        metadata: { eventTriggerId: triggeredBy },
        context: { event: { connectorId } },
        workflowDefinition: {
          triggers: [
            { type: triggeredBy, 'connector-id': '*', quota },
            { type: triggeredBy, 'connector-id': 'team', quota: { ...quota, key: 'team' } },
          ],
        },
      })
    );
    countQuotaUsage.mockResolvedValue([0, 0]);
    await quotas.applyTriggerQuotas(repository, runs);
    expect(runs.map(({ quotaKey }) => quotaKey)).toEqual(['team', triggeredBy]);
  });

  it.each(['manual', 'workflow-step', 'plugin-origin'])(
    'uses the manual quota for %s',
    async (triggeredBy) => {
      const execution = run({ triggeredBy });
      countQuotaUsage.mockResolvedValue([0]);
      await quotas.applyTriggerQuotas(repository, [execution]);
      expect(execution.quotaKey).toBe('manual');
    }
  );

  it.each(['scheduled', 'alert', 'form'])(
    'does not fall back to manual for %s',
    async (triggeredBy) => {
      const execution = run({
        triggeredBy,
        workflowDefinition: {
          triggers: [...definition.triggers, { type: triggeredBy, quota }],
        },
      });
      countQuotaUsage.mockResolvedValue([0]);
      await quotas.applyTriggerQuotas(repository, [execution]);
      expect(execution.quotaKey).toBe(triggeredBy);
    }
  );

  it('uses the alert quota for Alerting v2 action policies, never the manual one', async () => {
    const triggers = [{ type: 'manual', quota }];
    const manualOnly = run({ triggeredBy: 'action_policy', workflowDefinition: { triggers } });
    const withAlert = run({
      triggeredBy: 'action_policy',
      workflowDefinition: { triggers: [...triggers, { type: 'alert', quota }] },
    });
    countQuotaUsage.mockResolvedValue([0]);
    await quotas.applyTriggerQuotas(repository, [manualOnly, withAlert]);
    expect(manualOnly.quotaKey).toBeUndefined();
    expect(withAlert.quotaKey).toBe('alert');
  });

  it('does no quota IO for unconfigured, test, inline, unmatched and rejected runs', async () => {
    const runs = [
      run({ workflowDefinition: { triggers: [{ type: 'manual' }] } }),
      run({ isTestRun: true }),
      run({ isEphemeral: true }),
      run({ triggeredBy: 'alert' }),
      run({ status: ExecutionStatus.FAILED }),
      run({
        triggeredBy: 'alerting.alertStatusChanged',
        metadata: { eventTriggerId: 'alerting.alertStatusChanged' },
      }),
    ];
    await quotas.applyTriggerQuotas(repository, runs);
    expect(countQuotaUsage).not.toHaveBeenCalled();
    expect(runs.every(({ quotaKey }) => !quotaKey)).toBe(true);
  });

  it('separates spaces, workflows and recreated workflows even if their keys match', async () => {
    const runs = [
      run(),
      run({ spaceId: 'dev' }),
      run({ workflowId: 'other' }),
      run({ workflowUid: 'new' }),
    ];
    countQuotaUsage.mockResolvedValue([2, 0, 0, 0]);
    await quotas.applyTriggerQuotas(repository, runs);
    expect(runs.map(({ quotaKey }) => quotaKey)).toEqual([undefined, 'manual', 'manual', 'manual']);
    expect(runs[0].status).toBe(ExecutionStatus.SKIPPED);
  });

  it('reports each shared key once with actual usage and a UTC reset despite settings.timezone', async () => {
    countQuotaUsage.mockResolvedValue([7, 0]);
    const result = await getTriggerQuotaUsage(
      repository,
      [
        { id: 'checkout', definition },
        { id: 'empty', definition: null },
      ],
      'prod'
    );
    expect(result).toEqual({
      checkout: [
        { ...quota, key: 'alerts', used: 7, resetsAt: expect.stringMatching(/T00:00:00\.000Z$/) },
        { ...quota, key: 'manual', used: 0, resetsAt: expect.stringMatching(/T00:00:00\.000Z$/) },
      ],
      empty: [],
    });
    expect(countQuotaUsage).toHaveBeenCalledTimes(1);
  });
});
