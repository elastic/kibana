/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RuntimeWindows, SubActionStats } from './runtime_report';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The OTel metrics of the deployments Elastic runs, across their clusters. */
export const METRICS_SOURCE = 'serverless-metrics-*:metrics-*.otel-*';

/**
 * When the failure classes (`error.failure_class`) started reaching the metrics: #306183 was
 * deployed on 2026-12-17. Before it every failure has no class, so a baseline reaching back past
 * it would show no failures of a class and every rate would look like a rise.
 */
export const CLASSIFICATION_SHIPPED_AT = new Date('2026-12-17T09:00:00Z');

export interface RuntimeWindowOptions {
  readonly now: Date;
  readonly recentDays?: number;
  /** How far back the baseline reaches, at most; it also starts no earlier than the classes. */
  readonly baselineDays?: number;
  /** The shortest baseline a rise is judged against. */
  readonly minBaselineDays?: number;
  readonly classifiedSince?: Date;
}

export interface RuntimeTimeRange {
  readonly recentStart: Date;
  readonly baselineStart: Date;
  readonly windows: RuntimeWindows;
}

export const computeRuntimeWindows = ({
  now,
  recentDays = 7,
  baselineDays = 28,
  minBaselineDays = 7,
  classifiedSince = CLASSIFICATION_SHIPPED_AT,
}: RuntimeWindowOptions): RuntimeTimeRange => {
  const recentStart = new Date(now.getTime() - recentDays * DAY_MS);
  const earliest = new Date(recentStart.getTime() - baselineDays * DAY_MS);
  // Never after the recent window: a baseline that hasn't started yet is empty.
  const baselineStart = new Date(
    Math.min(Math.max(earliest.getTime(), classifiedSince.getTime()), recentStart.getTime())
  );
  const actualDays = (recentStart.getTime() - baselineStart.getTime()) / DAY_MS;
  return {
    recentStart,
    baselineStart,
    windows: {
      recentDays,
      baselineDays: Math.round(actualDays * 10) / 10,
      baselineUsable: actualDays >= minBaselineDays,
    },
  };
};

/**
 * `handler` is the classifier's fallback: it also covers checks the connector throws on purpose and
 * vendor errors rethrown without their cause, such as bad credentials. Only these error names mean
 * the handler crashed on the data it got, which is a bug in the connector.
 */
const HANDLER_CRASH =
  'failure_class == "handler" AND error_name IN ("TypeError", "SyntaxError", "ReferenceError")';

const EXECUTIONS = 'TO_LONG(metrics.kibana.actions.connector.execute.count)';

/**
 * One row per spec connector and sub-action: its executions and failures in the recent window and
 * in the baseline before it, with the deployments (projects) the recent failures came from. The
 * counter is a `counter_long` in current indices and a `long` in older ones, so it is cast.
 */
export const RUNTIME_QUERY = [
  `FROM ${METRICS_SOURCE}`,
  `| WHERE scope.name == "kibana.actions" AND ${EXECUTIONS} IS NOT NULL AND attributes.connector.spec_based == true AND @timestamp >= TO_DATETIME(?baseline_start)`,
  '| EVAL recent = @timestamp >= TO_DATETIME(?recent_start), sub_action = COALESCE(attributes.connector.sub_action, "default"), failed = attributes.success == false, failure_class = attributes.error.failure_class, error_name = attributes.error.name, status = attributes.error.status_code, deployment = resource.attributes.project_id',
  `| STATS executions = SUM(${EXECUTIONS}) WHERE recent,`,
  `    baseline_executions = SUM(${EXECUTIONS}) WHERE NOT recent,`,
  `    handler_failures = SUM(${EXECUTIONS}) WHERE recent AND failed AND ${HANDLER_CRASH},`,
  `    handler_deployments = COUNT_DISTINCT(deployment) WHERE recent AND failed AND ${HANDLER_CRASH},`,
  // A 429 is the vendor limiting the rate, not a request the connector got wrong
  `    vendor_4xx_failures = SUM(${EXECUTIONS}) WHERE recent AND failed AND failure_class == "vendor_4xx" AND status != "429",`,
  '    vendor_4xx_deployments = COUNT_DISTINCT(deployment) WHERE recent AND failed AND failure_class == "vendor_4xx" AND status != "429",',
  `    vendor_4xx_baseline_failures = SUM(${EXECUTIONS}) WHERE NOT recent AND failed AND failure_class == "vendor_4xx" AND status != "429"`,
  '  BY connector = attributes.connector.type, sub_action',
  '| WHERE executions > 0',
  '| LIMIT 5000',
].join('\n');

export const runtimeQueryParams = ({
  recentStart,
  baselineStart,
}: Pick<RuntimeTimeRange, 'recentStart' | 'baselineStart'>): Array<Record<string, string>> => [
  { recent_start: recentStart.toISOString() },
  { baseline_start: baselineStart.toISOString() },
];

export interface EsqlResult {
  readonly columns: ReadonlyArray<{ readonly name: string }>;
  readonly values: ReadonlyArray<ReadonlyArray<unknown>>;
  /** Set when shards or clusters didn't answer, so the rows cover only part of the data. */
  readonly is_partial?: boolean;
  /** Cross-cluster metadata: how many clusters were searched, skipped or only partly searched. */
  readonly _clusters?: {
    readonly skipped?: number;
    readonly partial?: number;
    readonly failed?: number;
  };
}

/**
 * Why the rows can't be trusted to cover every deployment, if they can't: a query that reached
 * only some shards or clusters still answers 200, and the deployments it missed may be the failing
 * ones.
 */
export const partialResultReason = ({ is_partial: isPartial, _clusters: clusters }: EsqlResult) => {
  if (isPartial === true) {
    return 'The metrics query returned partial results';
  }
  const incomplete = (['skipped', 'partial', 'failed'] as const).filter(
    (status) => (clusters?.[status] ?? 0) > 0
  );
  return incomplete.length > 0
    ? `The metrics query did not search every cluster completely (${incomplete.join(', ')})`
    : undefined;
};

const numberOf = (value: unknown): number => (typeof value === 'number' ? value : 0);

/** Reads the rows of an ES|QL result by column name; a null aggregate is zero. */
export const parseRuntimeRows = ({ columns, values }: EsqlResult): SubActionStats[] => {
  const index = new Map(columns.map(({ name }, position) => [name, position]));
  const at = (row: ReadonlyArray<unknown>, name: string): unknown => {
    const position = index.get(name);
    return position === undefined ? undefined : row[position];
  };
  return values.flatMap((row): SubActionStats[] => {
    const connector = at(row, 'connector');
    const subAction = at(row, 'sub_action');
    if (typeof connector !== 'string' || typeof subAction !== 'string') {
      return [];
    }
    return [
      {
        connector,
        subAction,
        executions: numberOf(at(row, 'executions')),
        baselineExecutions: numberOf(at(row, 'baseline_executions')),
        handler: {
          failures: numberOf(at(row, 'handler_failures')),
          deployments: numberOf(at(row, 'handler_deployments')),
        },
        vendor4xx: {
          failures: numberOf(at(row, 'vendor_4xx_failures')),
          deployments: numberOf(at(row, 'vendor_4xx_deployments')),
          baselineFailures: numberOf(at(row, 'vendor_4xx_baseline_failures')),
        },
      },
    ];
  });
};
