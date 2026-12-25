/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Arrival, Severity } from './replay_types';

export const BATCH_ALERT_CAP = 100;
export const MIN_ALERTS_PER_RULE = 30;
export const BATCH_OVERHEAD_COST = 5;
export const ALERT_COST = 1;

const URGENT: readonly Severity[] = ['high', 'critical'];

export const sweepBudgetOf = (budgetPerHour: number, intervalMinutes: number): number =>
  Math.floor((budgetPerHour * intervalMinutes) / 60);

const compareAlerts = (a: Arrival, b: Arrival): number =>
  b.riskScore - a.riskScore || a.atMs - b.atMs || a.id.localeCompare(b.id);

export interface Batch {
  ruleId: string;
  alerts: Arrival[];
}

export interface Allocation {
  batches: Batch[];
  cost: number;
}

export interface AllocateOptions {
  alerts: readonly Arrival[];
  budget: number;
  maxBatches: number;
  severityFirst: boolean;
}

interface RuleQueue {
  ruleId: string;
  top: Arrival;
  alerts: Arrival[];
  firstShare: number;
}

const queuesOf = (alerts: readonly Arrival[], severityFirst: boolean): RuleQueue[] => {
  const byRule = new Map<string, Arrival[]>();
  for (const alert of alerts) {
    byRule.set(alert.ruleId, [...(byRule.get(alert.ruleId) ?? []), alert]);
  }
  return [...byRule.entries()]
    .map(([ruleId, ruleAlerts]) => {
      const byRisk = [...ruleAlerts].sort(compareAlerts);
      const urgent = byRisk.some(({ severity }) => URGENT.includes(severity));
      return {
        ruleId,
        top: byRisk[0],
        alerts: byRisk,
        firstShare: severityFirst && urgent ? BATCH_ALERT_CAP : MIN_ALERTS_PER_RULE,
      };
    })
    .sort((a, b) => compareAlerts(a.top, b.top) || a.ruleId.localeCompare(b.ruleId));
};

export const allocateBudget = ({
  alerts,
  budget,
  maxBatches,
  severityFirst,
}: AllocateOptions): Allocation => {
  const queues = queuesOf(alerts, severityFirst);
  const isFull = ({ firstShare }: RuleQueue): boolean => firstShare === BATCH_ALERT_CAP;
  const ordered = [...queues.filter(isFull), ...queues.filter((queue) => !isFull(queue))];
  const served: Array<{ queue: RuleQueue; take: number }> = [];
  let remaining = budget;
  for (const queue of ordered) {
    if (served.length < maxBatches && remaining >= BATCH_OVERHEAD_COST + ALERT_COST) {
      const affordable = Math.floor((remaining - BATCH_OVERHEAD_COST) / ALERT_COST);
      const take = Math.min(queue.firstShare, BATCH_ALERT_CAP, queue.alerts.length, affordable);
      served.push({ queue, take });
      remaining -= BATCH_OVERHEAD_COST + take * ALERT_COST;
    }
  }
  let grew = true;
  while (grew && remaining >= ALERT_COST) {
    grew = false;
    for (const entry of served) {
      if (
        remaining >= ALERT_COST &&
        entry.take < Math.min(BATCH_ALERT_CAP, entry.queue.alerts.length)
      ) {
        entry.take += 1;
        remaining -= ALERT_COST;
        grew = true;
      }
    }
  }
  return {
    batches: served.map(({ queue, take }) => ({
      ruleId: queue.ruleId,
      alerts: queue.alerts.slice(0, take),
    })),
    cost: budget - remaining,
  };
};
