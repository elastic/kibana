/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getTrailRunGroups,
  MAX_TRAIL_VERDICT_SCAN,
  type TrailListResponse,
  type TrailRange,
  type TrailRunGroup,
} from '@kbn/alertzero-common';
import type { WorkflowExecutionListItemDto } from '@kbn/workflows';
import { ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID } from '@kbn/workflows/managed';
import type { ClassifyOutput } from './readers/classify_output';
import { CLASSIFY_SOURCE_INCLUDES, readClassifyOutputs } from './readers/executions_reader';
import {
  firstAlertIdsByExecution,
  rangeToStart,
  readAlertRules,
  toTrailListItem,
  toVerdictCounts,
} from './list_trails';
import type { TrailDeps } from './resolve_trail';

/** The most runs one `searchExecutions` call returns while scanning. */
const SCAN_PAGE_SIZE = 100;

export interface ListTrailsByVerdictInput {
  range: TrailRange;
  verdict: TrailRunGroup;
  /** 1-based, within the runs of the group. */
  page: number;
  perPage: number;
}

export interface ListTrailsByVerdictOptions {
  /** The most runs to scan; defaults to `MAX_TRAIL_VERDICT_SCAN`. */
  maxScan?: number;
}

interface ScannedRun {
  execution: WorkflowExecutionListItemDto;
  output?: ClassifyOutput;
  groups: TrailRunGroup[];
}

/**
 * The newest runs of the range, at most `maxScan`, in pages of at most `SCAN_PAGE_SIZE` with one
 * batched read of the classify outputs per page. `total` is the number of runs in the range.
 */
const scanRuns = async (
  range: TrailRange,
  maxScan: number,
  {
    management,
    spaceId,
    request,
    logger,
  }: Pick<TrailDeps, 'management' | 'spaceId' | 'request' | 'logger'>
): Promise<{ runs: ScannedRun[]; total: number }> => {
  const startedAfter = rangeToStart(range);
  const pageSize = Math.min(SCAN_PAGE_SIZE, maxScan);
  const runs: ScannedRun[] = [];
  let total = 0;

  for (let page = 1; ; page++) {
    const search = await management.searchExecutions(
      {
        workflowId: ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID,
        startedAfter,
        sortOrder: 'desc',
        page,
        size: pageSize,
      },
      spaceId,
      request
    );
    total = search.total;
    const results = search.results.slice(0, maxScan - runs.length);
    if (results.length === 0) break;

    const outputs = await readClassifyOutputs(
      results.map(({ id }) => id),
      { management, spaceId, request, logger },
      CLASSIFY_SOURCE_INCLUDES
    );
    for (const execution of results) {
      const output = outputs.get(execution.id);
      runs.push({
        execution,
        output,
        groups: getTrailRunGroups(output ? toVerdictCounts(output) : undefined),
      });
    }
    if (runs.length >= maxScan || runs.length >= total) break;
  }

  return { runs, total };
};

/**
 * One page of the batch runs of a group (true positive, false positive or other), newest first. A
 * run's group is only known once its classify output is read, so the newest `maxScan` runs of the
 * range are scanned and grouped in memory; `verdictTotals` counts the runs of each group among
 * them (a run is in every group it has alerts in) and `truncated` says the range holds more runs
 * than were scanned. Only the returned page's rows read their rule, in one read.
 */
export const listTrailsByVerdict = async (
  { range, verdict, page, perPage }: ListTrailsByVerdictInput,
  deps: Pick<TrailDeps, 'management' | 'esClient' | 'spaceId' | 'request' | 'logger'>,
  { maxScan = MAX_TRAIL_VERDICT_SCAN }: ListTrailsByVerdictOptions = {}
): Promise<TrailListResponse> => {
  const { runs, total: rangeTotal } = await scanRuns(range, maxScan, deps);

  const countRuns = (group: TrailRunGroup): number =>
    runs.filter(({ groups }) => groups.includes(group)).length;
  const verdictTotals: Record<TrailRunGroup, number> = {
    true_positive: countRuns('true_positive'),
    false_positive: countRuns('false_positive'),
    other: countRuns('other'),
  };
  const truncated = rangeTotal > runs.length;

  const inGroup = runs.filter(({ groups }) => groups.includes(verdict));
  const pageRuns = inGroup.slice((page - 1) * perPage, page * perPage);
  const total = inGroup.length;
  if (pageRuns.length === 0) return { items: [], total, page, perPage, verdictTotals, truncated };

  const firstAlertIds = firstAlertIdsByExecution(
    new Map(pageRuns.flatMap(({ execution, output }) => (output ? [[execution.id, output]] : [])))
  );
  const rules = await readAlertRules([...new Set(firstAlertIds.values())], deps);

  const items = pageRuns.map(({ execution, output }) => {
    const firstAlertId = firstAlertIds.get(execution.id);
    return toTrailListItem(
      execution,
      output,
      firstAlertId === undefined ? undefined : rules.get(firstAlertId)
    );
  });

  return { items, total, page, perPage, verdictTotals, truncated };
};
