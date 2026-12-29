/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionStatus } from '../../../../types';

import type { TrackedUpgrade } from './upgrade_progress';
import { getUpgradeProgress } from './upgrade_progress';

const NOW = new Date('2026-12-14T10:00:00Z').getTime();

const tracked: TrackedUpgrade = {
  actionId: 'action-1',
  targetVersion: '9.2.1',
  label: '9.1.x',
  agentCount: 100,
  startedAt: new Date(NOW - 60 * 1000).toISOString(),
};

const action = (overrides: Partial<ActionStatus> = {}): ActionStatus =>
  ({
    actionId: 'action-1',
    type: 'UPGRADE',
    status: 'IN_PROGRESS',
    nbAgentsActioned: 100,
    nbAgentsActionCreated: 100,
    nbAgentsAck: 0,
    nbAgentsFailed: 0,
    creationTime: new Date(NOW - 60 * 1000).toISOString(),
    ...overrides,
  }) as ActionStatus;

describe('getUpgradeProgress', () => {
  it('is starting while the action is not reported yet', () => {
    expect(getUpgradeProgress(tracked, undefined, NOW)).toMatchObject({
      phase: 'starting',
      isActive: true,
      total: 100,
      percent: 0,
    });
  });

  it('gives up on an action that never shows up', () => {
    const old = { ...tracked, startedAt: new Date(NOW - 10 * 60 * 1000).toISOString() };

    expect(getUpgradeProgress(old, undefined, NOW)).toMatchObject({
      phase: 'starting',
      isActive: false,
    });
  });

  it('reports the progress of an upgrade that is running', () => {
    expect(
      getUpgradeProgress(tracked, action({ nbAgentsAck: 40, nbAgentsFailed: 10 }), NOW)
    ).toEqual({
      phase: 'inProgress',
      isActive: true,
      upgraded: 40,
      failed: 10,
      total: 100,
      percent: 50,
    });
  });

  it('keeps following an upgrade after its rollout period passed', () => {
    expect(
      getUpgradeProgress(tracked, action({ status: 'ROLLOUT_PASSED', nbAgentsAck: 30 }), NOW)
    ).toMatchObject({ phase: 'inProgress', isActive: true, percent: 30 });
  });

  it('uses the number of agents the action targets, which can be lower than the group', () => {
    expect(
      getUpgradeProgress(tracked, action({ nbAgentsActioned: 80, nbAgentsAck: 40 }), NOW)
    ).toMatchObject({ total: 80, percent: 50 });
  });

  it('is scheduled until the start time, when nothing ran yet', () => {
    const startTime = new Date(NOW + 60 * 60 * 1000).toISOString();

    expect(getUpgradeProgress(tracked, action({ startTime }), NOW)).toMatchObject({
      phase: 'scheduled',
      isActive: true,
      scheduledFor: startTime,
    });
  });

  it('is in progress once the start time passed', () => {
    const startTime = new Date(NOW - 60 * 1000).toISOString();

    expect(getUpgradeProgress(tracked, action({ startTime }), NOW).phase).toBe('inProgress');
  });

  it.each([
    ['COMPLETE', 0, 'complete'],
    ['COMPLETE', 3, 'completeWithFailures'],
    ['FAILED', 0, 'failed'],
    ['EXPIRED', 0, 'expired'],
    ['CANCELLED', 0, 'cancelled'],
  ] as const)('is %s with %s failures: %s', (status, failed, phase) => {
    const progress = getUpgradeProgress(
      tracked,
      action({ status, nbAgentsFailed: failed, nbAgentsAck: 100 - failed }),
      NOW
    );

    expect(progress).toMatchObject({ phase, isActive: false });
  });

  it('never goes over 100 percent', () => {
    expect(
      getUpgradeProgress(tracked, action({ nbAgentsAck: 90, nbAgentsFailed: 30 }), NOW).percent
    ).toBe(100);
  });
});
