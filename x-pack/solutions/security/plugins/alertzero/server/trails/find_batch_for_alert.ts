/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrailResolution } from '@kbn/alertzero-common';
import { ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID } from '@kbn/workflows/managed';
import { parseAlertTags } from './group_alerts';
import { readAlertDocuments } from './readers/alerts_reader';
import { classifiedAlertIds } from './readers/classify_output';
import { unavailableFromReadError } from './readers/error_status';
import { CLASSIFY_SOURCE_INCLUDES, readClassifyOutputs } from './readers/executions_reader';
import type { ExecutionReaderDeps } from './readers/executions_reader';
import { resolveTrail } from './resolve_trail';
import type { TrailDeps } from './resolve_trail';

/** Batch runs per page of the scan. */
const SCAN_PAGE_SIZE = 25;

/** Pages of batch runs scanned for an alert: a bounded window, never an open-ended walk. */
export const MAX_ALERT_SCAN_PAGES = 4;

const ALERTZERO_TAG_PREFIX = 'az:';

/**
 * Batch runs started at or after `startedAfter`, oldest first, whose `classify_alerts` output lists
 * the alert (as a verdict or as missing). Reads one page of runs and one `getStepOutputs` call per
 * page, and stops at the last page or after `MAX_ALERT_SCAN_PAGES`.
 */
const scanForRuns = async (
  alertId: string,
  startedAfter: string,
  deps: TrailDeps
): Promise<string[]> => {
  const { management, spaceId, request, logger } = deps;
  const readerDeps: ExecutionReaderDeps = { management, spaceId, request, logger };
  const matches: string[] = [];

  for (let page = 1; page <= MAX_ALERT_SCAN_PAGES; page++) {
    const { results, total } = await management.searchExecutions(
      {
        workflowId: ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID,
        startedAfter,
        sortOrder: 'asc',
        page,
        size: SCAN_PAGE_SIZE,
      },
      spaceId,
      request
    );

    const executionIds = results.map(({ id }) => id);
    const outputs = await readClassifyOutputs(executionIds, readerDeps, CLASSIFY_SOURCE_INCLUDES);
    for (const executionId of executionIds) {
      const output = outputs.get(executionId);
      if (output && classifiedAlertIds(output).includes(alertId)) matches.push(executionId);
    }

    if (results.length < SCAN_PAGE_SIZE || page * SCAN_PAGE_SIZE >= total) break;
  }
  return matches;
};

/**
 * Finds the batch run that triaged an alert and resolves its trail, focused on the alert.
 *
 * The batch is found only by scanning batch runs for one whose `classify_alerts` output lists the
 * alert. An Investigation's `workflow_execution_ids` is never used for that: for an alert that
 * joined a proposal it names the owner's batch, not the batch that triaged the alert.
 *
 * Order of checks:
 * 1. The alert is not found (or not visible): `not_found`. A 403 on the read is `forbidden`, a
 *    missing alerts index `not_found`; any other error is rethrown.
 * 2. It carries no `az:` tag: `not_triaged` (no scan; nothing of AlertZero ever touched it).
 * 3. Scan the runs started after its `@timestamp` (skipped when it has no usable timestamp). Any
 *    match wins, even over a `pending` or `failed` tag: the run is the evidence, and the latest
 *    match is used, with `earlierAttempts` = matches - 1. A 403 or missing index on the scan reads
 *    gives `forbidden` / `not_found`; any other error is rethrown.
 * 4. No match: `az:triage_pending` gives `pending` (a claim newer than any failure), else
 *    `az:triage_failed` gives `failed`, else `not_found` (older than retention, or never listed).
 */
export const findBatchForAlert = async (
  { alertId }: { alertId: string },
  deps: TrailDeps
): Promise<TrailResolution> => {
  const { esClient, spaceId, logger } = deps;

  // Forbidden or a missing index on the alert read or on the scan is a typed result; any other
  // error is rethrown unchanged and the route layer maps it to a 500.
  let document: Awaited<ReturnType<typeof readAlertDocuments>>[number] | undefined;
  try {
    [document] = await readAlertDocuments(esClient, spaceId, [alertId]);
  } catch (error) {
    const unavailable = unavailableFromReadError(error, 'the alert', logger);
    if (unavailable) return unavailable;
    throw error;
  }
  if (!document) return { kind: 'unavailable', reason: 'not_found' };

  const { alert, timestamp } = document;
  if (!alert.tags.some((tag) => tag.startsWith(ALERTZERO_TAG_PREFIX))) {
    return { kind: 'unavailable', reason: 'not_triaged' };
  }

  let matches: string[] = [];
  if (timestamp !== undefined) {
    try {
      matches = await scanForRuns(alertId, timestamp, deps);
    } catch (error) {
      const unavailable = unavailableFromReadError(error, 'the batch runs', logger);
      if (unavailable) return unavailable;
      throw error;
    }
  }
  const latest = matches[matches.length - 1];
  if (latest !== undefined) {
    return resolveTrail(
      { batchExecutionId: latest, focusAlertId: alertId, earlierAttempts: matches.length - 1 },
      deps
    );
  }

  const { pending, failed } = parseAlertTags(alert.tags);
  if (pending) return { kind: 'unavailable', reason: 'pending' };
  if (failed) return { kind: 'unavailable', reason: 'failed' };
  return { kind: 'unavailable', reason: 'not_found' };
};
