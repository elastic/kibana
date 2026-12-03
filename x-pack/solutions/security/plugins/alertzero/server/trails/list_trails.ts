/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type TrailListItem,
  type TrailListResponse,
  type TrailRange,
  type TrailVerdict,
} from '@kbn/alertzero-common';
import { ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID } from '@kbn/workflows/managed';
import type { WorkflowExecutionListItemDto } from '@kbn/workflows';
import { readAlerts } from './readers/alerts_reader';
import type { ClassifyOutput } from './readers/classify_output';
import { classifiedAlertIds } from './readers/classify_output';
import { CLASSIFY_SOURCE_INCLUDES, readClassifyOutputs } from './readers/executions_reader';
import type { TrailDeps } from './resolve_trail';

const HOUR_MS = 60 * 60 * 1000;

const RANGE_HOURS: Record<TrailRange, number> = { '24h': 24, '7d': 7 * 24, '30d': 30 * 24 };

/** The ISO start of a look-back range: `now` minus the range. */
export const rangeToStart = (range: TrailRange, now: Date = new Date()): string =>
  new Date(now.getTime() - RANGE_HOURS[range] * HOUR_MS).toISOString();

export interface ListTrailsInput {
  range: TrailRange;
  /** 1-based. */
  page: number;
  perPage: number;
}

const countVerdicts = ({ verdicts }: ClassifyOutput, classification: string): number =>
  verdicts.filter((verdict) => verdict.classification === classification).length;

export const toVerdictCounts = (output: ClassifyOutput): Partial<Record<TrailVerdict, number>> => {
  const { truePositiveCount, falsePositiveCount, inconclusiveCount, verdicts, missingAlertIds } =
    output;
  const verdictIds = new Set(verdicts.map(({ alertId }) => alertId));
  const noVerdict = new Set(missingAlertIds.filter((id) => !verdictIds.has(id))).size;

  return {
    true_positive: truePositiveCount ?? countVerdicts(output, 'true_positive'),
    false_positive: falsePositiveCount ?? countVerdicts(output, 'false_positive'),
    inconclusive: inconclusiveCount ?? countVerdicts(output, 'inconclusive'),
    ...(noVerdict > 0 ? { no_verdict: noVerdict } : {}),
  };
};

/** The rule an alert was raised by. */
export interface AlertRule {
  ruleName?: string;
  ruleId?: string;
}

/** The rules by alert id from one read; a failing read leaves every rule unknown. */
export const readAlertRules = async (
  alertIds: string[],
  { esClient, spaceId, logger }: Pick<TrailDeps, 'esClient' | 'spaceId' | 'logger'>
): Promise<Map<string, AlertRule>> => {
  if (alertIds.length === 0) return new Map();
  try {
    const alerts = await readAlerts(esClient, spaceId, alertIds);
    return new Map(alerts.map(({ id, ruleName, ruleId }) => [id, { ruleName, ruleId }]));
  } catch (error) {
    logger.warn(`Trails list: could not read the alerts for the rule names: ${error}`);
    return new Map();
  }
};

/** The first alert each run lists, by execution id; a run with no readable output has none. */
export const firstAlertIdsByExecution = (
  outputs: Map<string, ClassifyOutput>
): Map<string, string> => {
  const firstAlertIds = new Map<string, string>();
  for (const [executionId, output] of outputs) {
    const [firstAlertId] = classifiedAlertIds(output);
    if (firstAlertId !== undefined) firstAlertIds.set(executionId, firstAlertId);
  }
  return firstAlertIds;
};

/** One list row from a run, its classify output and the rule of its first alert. */
export const toTrailListItem = (
  {
    id,
    startedAt,
    duration,
    status,
  }: Pick<WorkflowExecutionListItemDto, 'id' | 'startedAt' | 'duration' | 'status'>,
  output: ClassifyOutput | undefined,
  rule: AlertRule | undefined
): TrailListItem => ({
  batchExecutionId: id,
  workflowId: ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID,
  ruleId: rule?.ruleId,
  startedAt,
  durationMs: duration ?? undefined,
  status,
  ruleName: rule?.ruleName,
  alertCount: output ? classifiedAlertIds(output).length : undefined,
  verdictCounts: output ? toVerdictCounts(output) : undefined,
});

/**
 * One page of batch runs, newest first. A row's counts come from one read of the page's
 * `classify_alerts` outputs and its rule name from one read of each run's first alert; the runs'
 * inputs are never read. A run without a classification output is still a row.
 */
export const listTrails = async (
  { range, page, perPage }: ListTrailsInput,
  deps: Pick<TrailDeps, 'management' | 'esClient' | 'spaceId' | 'request' | 'logger'>
): Promise<TrailListResponse> => {
  const { management, spaceId, request, logger } = deps;

  const { results, total } = await management.searchExecutions(
    {
      workflowId: ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID,
      startedAfter: rangeToStart(range),
      sortOrder: 'desc',
      page,
      size: perPage,
    },
    spaceId,
    request
  );
  if (results.length === 0) return { items: [], total, page, perPage };

  const outputs = await readClassifyOutputs(
    results.map(({ id }) => id),
    { management, spaceId, request, logger },
    CLASSIFY_SOURCE_INCLUDES
  );
  const firstAlertIds = firstAlertIdsByExecution(outputs);
  const rules = await readAlertRules([...new Set(firstAlertIds.values())], deps);

  const items = results.map((execution) => {
    const firstAlertId = firstAlertIds.get(execution.id);
    return toTrailListItem(
      execution,
      outputs.get(execution.id),
      firstAlertId === undefined ? undefined : rules.get(firstAlertId)
    );
  });

  return { items, total, page, perPage };
};
