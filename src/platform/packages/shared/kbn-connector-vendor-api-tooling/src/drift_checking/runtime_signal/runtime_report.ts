/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** What the connector execution counters say about a sub-action over the recent window. */
export interface SubActionStats {
  readonly connector: string;
  readonly subAction: string;
  /** Executions in the recent window, successes and failures. */
  readonly executions: number;
  /** Executions in the baseline window, counted only since failures carried a class. */
  readonly baselineExecutions: number;
  /** Failures in connector code: exceptions the handler threw, not vendor answers. */
  readonly handler: { readonly failures: number; readonly deployments: number };
  /** Failures the vendor answered with a 4xx, leaving out a rate limit. */
  readonly vendor4xx: {
    readonly failures: number;
    readonly deployments: number;
    readonly baselineFailures: number;
  };
}

export type RuntimeFindingKind = 'handler' | 'vendor_4xx';

export interface RuntimeFinding {
  readonly kind: RuntimeFindingKind;
  readonly subAction: string;
  /** The share of the recent executions that failed this way. */
  readonly rate: number;
  /** The share of the baseline's executions that did, for a rise. */
  readonly baselineRate?: number;
  readonly deployments: number;
}

/** Why something that looked like a finding isn't one. */
export type SuppressionReason = 'below_min_deployments' | 'no_baseline';

export interface SuppressedFinding {
  readonly kind: RuntimeFindingKind;
  readonly subAction: string;
  readonly reason: SuppressionReason;
  readonly rate: number;
  readonly deployments: number;
}

export type RuntimeOutcome = 'finding' | 'healthy' | 'unknown';

export interface ConnectorRuntime {
  readonly connector: string;
  /** `finding` or `healthy`: a connector with too little traffic to judge isn't in the report. */
  readonly outcome: 'finding' | 'healthy';
  readonly findings: readonly RuntimeFinding[];
  /** What was seen but held back, so thresholds can be tuned against it. */
  readonly suppressed: readonly SuppressedFinding[];
  /** The sub-actions with enough executions to judge. */
  readonly checkedSubActions: number;
  /**
   * The sub-actions judged clean: no finding, nothing suppressed and both failure rates under their
   * thresholds, so a rate that stopped rising but is still high doesn't count. An issue closes only
   * when every sub-action it lists is here.
   */
  readonly cleanSubActions: readonly string[];
}

export interface RuntimeThresholds {
  /** Distinct deployments that must show a failure before it is a finding. */
  readonly minDeployments: number;
  /** Executions a sub-action needs in the recent window to be judged at all. */
  readonly minExecutions: number;
  /** Executions the baseline needs for a rise to mean anything. */
  readonly minBaselineExecutions: number;
  /** The share of executions that fail in connector code, above which it is a finding. */
  readonly handlerRate: number;
  /** The share of executions the vendor rejects, below which a rise isn't a finding. */
  readonly vendor4xxRate: number;
  /** How many times its baseline the vendor-rejection rate must reach. */
  readonly vendor4xxRise: number;
}

export interface RuntimeWindows {
  readonly recentDays: number;
  /** Days of baseline that have failure classes, which may be fewer than the baseline asked for. */
  readonly baselineDays: number;
  /** Whether the baseline has enough days to compare against. */
  readonly baselineUsable: boolean;
}

/** The runtime check's result: `unavailable` says nothing about any connector. */
export interface RuntimeReport {
  readonly generatedAt: string;
  readonly status: 'ok' | 'unavailable';
  readonly error?: string;
  readonly windows: RuntimeWindows;
  readonly thresholds: RuntimeThresholds;
  readonly connectors: readonly ConnectorRuntime[];
}

/**
 * What the runtime check says about one connector. A connector that isn't in the report, or any
 * connector when the check was unavailable, is `unknown`: no evidence either way.
 */
export const runtimeOutcomeOf = (report: RuntimeReport, connector: string): RuntimeOutcome =>
  report.status === 'unavailable'
    ? 'unknown'
    : (report.connectors.find((entry) => entry.connector === connector)?.outcome ?? 'unknown');
