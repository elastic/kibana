/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  ConnectorRuntime,
  RuntimeFinding,
  RuntimeThresholds,
  RuntimeWindows,
  SubActionStats,
  SuppressedFinding,
} from './runtime_report';

export const DEFAULT_THRESHOLDS: RuntimeThresholds = {
  minDeployments: 2,
  minExecutions: 50,
  minBaselineExecutions: 200,
  handlerRate: 0.01,
  vendor4xxRate: 0.02,
  vendor4xxRise: 3,
};

// The query's rows come in no set order, and the findings are rendered in the order they're kept.
const bySubAction = (
  a: { subAction: string; kind: string },
  b: { subAction: string; kind: string }
): number =>
  a.subAction < b.subAction
    ? -1
    : a.subAction > b.subAction
      ? 1
      : a.kind < b.kind
        ? -1
        : a.kind > b.kind
          ? 1
          : 0;

const rateOf = (failures: number, executions: number): number =>
  executions > 0 ? failures / executions : 0;

interface Judged {
  readonly subAction: string;
  readonly findings: RuntimeFinding[];
  readonly suppressed: SuppressedFinding[];
  readonly clean: boolean;
}

const judgeSubAction = (
  stats: SubActionStats,
  windows: RuntimeWindows,
  thresholds: RuntimeThresholds
): Judged => {
  const findings: RuntimeFinding[] = [];
  const suppressed: SuppressedFinding[] = [];
  const { subAction, executions, handler, vendor4xx, baselineExecutions } = stats;

  // A connector's own exception rate above a threshold.
  const handlerRate = rateOf(handler.failures, executions);
  if (handler.failures > 0 && handlerRate >= thresholds.handlerRate) {
    const candidate = { kind: 'handler' as const, subAction, rate: handlerRate };
    if (handler.deployments >= thresholds.minDeployments) {
      findings.push({ ...candidate, deployments: handler.deployments });
    } else {
      suppressed.push({
        ...candidate,
        reason: 'below_min_deployments',
        deployments: handler.deployments,
      });
    }
  }

  // A vendor rejection rate that rose against the sub-action's own history. Without a baseline
  // of days that have classes, a rise can't be told from a rate that was always there.
  const vendorRate = rateOf(vendor4xx.failures, executions);
  if (vendor4xx.failures > 0 && vendorRate >= thresholds.vendor4xxRate) {
    const candidate = { kind: 'vendor_4xx' as const, subAction, rate: vendorRate };
    const hasBaseline =
      windows.baselineUsable && baselineExecutions >= thresholds.minBaselineExecutions;
    const baselineRate = rateOf(vendor4xx.baselineFailures, baselineExecutions);
    if (!hasBaseline) {
      suppressed.push({ ...candidate, reason: 'no_baseline', deployments: vendor4xx.deployments });
    } else if (vendorRate >= thresholds.vendor4xxRise * baselineRate) {
      if (vendor4xx.deployments >= thresholds.minDeployments) {
        findings.push({ ...candidate, baselineRate, deployments: vendor4xx.deployments });
      } else {
        suppressed.push({
          ...candidate,
          reason: 'below_min_deployments',
          deployments: vendor4xx.deployments,
        });
      }
    }
  }
  // Not rising isn't recovering: a baseline that has absorbed a break shows no rise at a rate that
  // is still far above what the sub-action should have.
  const clean =
    findings.length === 0 &&
    suppressed.length === 0 &&
    handlerRate < thresholds.handlerRate &&
    vendorRate < thresholds.vendor4xxRate;
  return { subAction, findings, suppressed, clean };
};

/**
 * Judges every connector with a sub-action that ran enough to say something about. A connector
 * is a finding when one of those sub-actions has a finding, and healthy when none does.
 */
export const evaluateRuntime = (
  stats: readonly SubActionStats[],
  windows: RuntimeWindows,
  thresholds: RuntimeThresholds = DEFAULT_THRESHOLDS
): ConnectorRuntime[] => {
  const byConnector = new Map<string, SubActionStats[]>();
  for (const entry of stats) {
    if (entry.executions >= thresholds.minExecutions) {
      byConnector.set(entry.connector, [...(byConnector.get(entry.connector) ?? []), entry]);
    }
  }
  return [...byConnector.entries()]
    .map(([connector, subActions]): ConnectorRuntime => {
      const judged = subActions.map((entry) => judgeSubAction(entry, windows, thresholds));
      const findings = judged.flatMap((entry) => entry.findings).sort(bySubAction);
      return {
        connector,
        outcome: findings.length > 0 ? 'finding' : 'healthy',
        findings,
        suppressed: judged.flatMap((entry) => entry.suppressed).sort(bySubAction),
        checkedSubActions: subActions.length,
        cleanSubActions: judged
          .filter(({ clean }) => clean)
          .map((entry) => entry.subAction)
          .sort(),
      };
    })
    .sort((a, b) => (a.connector < b.connector ? -1 : a.connector > b.connector ? 1 : 0));
};
