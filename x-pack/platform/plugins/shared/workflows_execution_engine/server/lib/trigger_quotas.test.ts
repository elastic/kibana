/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionStatus } from '@kbn/workflows';
import { applyTriggerQuotas, getTriggerQuotaUsage, withExecutionAdmission } from './trigger_quotas';
import { setConcurrencyGroupLock } from '../concurrency/concurrency_group_lock';

type Run = Parameters<typeof applyTriggerQuotas>[1][number];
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
  beforeEach(() => countQuotaUsage.mockReset());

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
    await applyTriggerQuotas(repository, [classic, universal, recovery]);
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

  it('admits only 20 of 200 simultaneous alerts with distinct concurrency keys', async () => {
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
    // Queue only calls with the same lock ID, so a missing or per-alert quota lock fails the test.
    const locks = new Map<string, Promise<void>>();
    setConcurrencyGroupLock({
      withLock(id, callback) {
        const result = (locks.get(id) ?? Promise.resolve()).then(callback);
        locks.set(
          id,
          result.then(() => undefined)
        );
        return result;
      },
    });
    const saved: Run[] = [];
    countQuotaUsage.mockImplementation(async () => [saved.filter((item) => item.quotaKey).length]);
    try {
      await Promise.all(
        runs.map((item) =>
          withExecutionAdmission(
            repository,
            item,
            async () => {
              saved.push(item);
            },
            async () => item.status
          )
        )
      );
      expect(saved).toHaveLength(200);
      expect(saved.filter((item) => item.quotaKey === 'alerts')).toHaveLength(20);
      expect(saved.filter((item) => item.status === ExecutionStatus.SKIPPED)).toHaveLength(180);
    } finally {
      setConcurrencyGroupLock(undefined);
    }
  });

  it('reports a broken stored condition only for that run, never as a quota bypass', async () => {
    const broken = run({
      workflowDefinition: {
        triggers: [{ type: 'manual', quota: { ...quota, condition: 'event.status: (' } }],
      },
    });
    const valid = run();
    countQuotaUsage.mockResolvedValue([0]);
    const errors = await applyTriggerQuotas(repository, [broken, valid]);
    const message = 'Failed to evaluate the trigger quota condition';
    expect([...errors]).toEqual([[broken, message]]);
    expect(valid.quotaKey).toBe('manual');
    const create = jest.fn();
    await expect(withExecutionAdmission(repository, broken, create, jest.fn())).rejects.toThrow(
      message
    );
    expect(create).not.toHaveBeenCalled();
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
    await applyTriggerQuotas(repository, runs);
    expect(runs.map(({ quotaKey }) => quotaKey)).toEqual(['team', triggeredBy]);
  });

  it.each(['manual', 'workflow-step', 'plugin-origin'])(
    'uses the manual quota for %s',
    async (triggeredBy) => {
      const execution = run({ triggeredBy });
      countQuotaUsage.mockResolvedValue([0]);
      await applyTriggerQuotas(repository, [execution]);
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
      await applyTriggerQuotas(repository, [execution]);
      expect(execution.quotaKey).toBe(triggeredBy);
    }
  );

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
    await applyTriggerQuotas(repository, runs);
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
    await applyTriggerQuotas(repository, runs);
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
