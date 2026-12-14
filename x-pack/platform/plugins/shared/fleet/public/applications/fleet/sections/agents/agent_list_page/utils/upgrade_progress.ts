/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionStatus } from '../../../../types';

/** An upgrade started from the "By version" view, followed through its action. */
export interface TrackedUpgrade {
  actionId: string;
  targetVersion: string;
  /** What was upgraded, for example `9.1.x`. */
  label: string;
  agentCount: number;
  startedAt: string;
}

export type UpgradePhase =
  /** The action was created but is not reported yet. */
  | 'starting'
  | 'scheduled'
  | 'inProgress'
  | 'complete'
  | 'completeWithFailures'
  | 'failed'
  | 'expired'
  | 'cancelled';

export interface UpgradeProgress {
  phase: UpgradePhase;
  /** Whether the upgrade is still going, so its status keeps being refreshed. */
  isActive: boolean;
  upgraded: number;
  failed: number;
  total: number;
  /** Share of the agents that were upgraded or failed, from 0 to 100. */
  percent: number;
  /** Start time of a scheduled upgrade. */
  scheduledFor?: string;
}

/** How long a created action may be missing from the action list before it is given up on. */
const MISSING_ACTION_GRACE_MS = 5 * 60 * 1000;

export const getUpgradeProgress = (
  tracked: TrackedUpgrade,
  action: ActionStatus | undefined,
  now: number = Date.now()
): UpgradeProgress => {
  if (!action) {
    const startedAt = new Date(tracked.startedAt).getTime();
    return {
      phase: 'starting',
      // An action that never shows up must not be polled forever
      isActive: Number.isNaN(startedAt) || now - startedAt < MISSING_ACTION_GRACE_MS,
      upgraded: 0,
      failed: 0,
      total: tracked.agentCount,
      percent: 0,
    };
  }

  const upgraded = action.nbAgentsAck ?? 0;
  const failed = action.nbAgentsFailed ?? 0;
  const total = action.nbAgentsActioned || tracked.agentCount;
  const percent = total > 0 ? Math.min(100, Math.round(((upgraded + failed) / total) * 100)) : 0;
  const base = { upgraded, failed, total, percent };

  switch (action.status) {
    case 'COMPLETE':
      return {
        ...base,
        phase: failed > 0 ? 'completeWithFailures' : 'complete',
        isActive: false,
      };
    case 'FAILED':
      return { ...base, phase: 'failed', isActive: false };
    case 'EXPIRED':
      return { ...base, phase: 'expired', isActive: false };
    case 'CANCELLED':
      return { ...base, phase: 'cancelled', isActive: false };
    default: {
      const isScheduled =
        Boolean(action.startTime) &&
        new Date(action.startTime!).getTime() > now &&
        upgraded + failed === 0;
      return isScheduled
        ? { ...base, phase: 'scheduled', isActive: true, scheduledFor: action.startTime }
        : { ...base, phase: 'inProgress', isActive: true };
    }
  }
};
