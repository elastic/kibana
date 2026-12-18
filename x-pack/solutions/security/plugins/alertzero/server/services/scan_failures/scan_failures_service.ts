/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import {
  SYSTEM_SECURITY_WORKER_CATALOG,
  SYSTEM_SECURITY_WORKER_IDS,
  type ScanFailuresResponse,
} from '@kbn/alertzero-common';
import { ExecutionStatus } from '@kbn/workflows';
import type { WorkflowExecutionDto, WorkflowExecutionListDto } from '@kbn/workflows';
import { ALERTZERO_ACTION_WORKFLOW_IDS } from '@kbn/workflows/managed';
import pMap from 'p-map';

export const SCAN_FAILURE_PAGE_SIZE = 100;
export const SCAN_FAILURE_MAX_PAGES = 5;
/** Parallel parent walks. Chains of one failure stay serial; siblings share the cache. */
const SCAN_FAILURE_ATTRIBUTION_CONCURRENCY = 8;
/** Worker → child → grandchild is the deepest AlertZero chain. Stop past that. */
const SCAN_FAILURE_MAX_PARENT_HOPS = 8;
const WORKFLOW_STEP_TRIGGER = 'workflow-step';
/** The engine gives a cancelled child no error type, only this message. */
const CANCELLED_CHILD_MESSAGE = 'Sub-workflow execution cancelled';

const EMPTY_SCAN_FAILURES: ScanFailuresResponse = {
  workers: [],
  unknown: false,
  lastFailedAt: null,
};

const CATALOG_WORKER_IDS = new Set<string>(SYSTEM_SECURITY_WORKER_IDS);
const ACTION_WORKFLOW_IDS = new Set<string>(ALERTZERO_ACTION_WORKFLOW_IDS);

const isCatalogWorkerId = (definitionId: string | undefined): boolean =>
  definitionId != null && CATALOG_WORKER_IDS.has(definitionId);

const isActionWorkflowId = (definitionId: string | undefined): boolean =>
  definitionId != null && ACTION_WORKFLOW_IDS.has(definitionId);

export type FailedExecutionPage = Pick<WorkflowExecutionListDto, 'results' | 'total'>;

export interface FailedExecutionSearch {
  searchFailedManagedExecutions(
    params: { page: number; size: number },
    spaceId: string,
    request: KibanaRequest
  ): Promise<FailedExecutionPage>;

  getLatestWorkflowExecution(
    workflowId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<FailedExecutionPage['results'][number] | undefined>;

  getWorkflowExecution(
    workflowExecutionId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowExecutionDto | null>;
}

interface AttributableExecution {
  id?: string;
  originManagedWorkflowId?: string | null;
  workflowId?: string;
  triggeredBy?: string;
  error?: { message?: string } | null;
  context?: { parentWorkflowExecutionId?: string };
}

type LoadExecution = (executionId: string) => Promise<AttributableExecution | null>;

const definitionIdOf = (execution: {
  originManagedWorkflowId?: string | null;
  workflowId?: string;
}): string | undefined => execution.originManagedWorkflowId || execution.workflowId || undefined;

const parentExecutionIdOf = (execution: AttributableExecution): string | undefined => {
  const parentId = execution.context?.parentWorkflowExecutionId;
  return typeof parentId === 'string' && parentId.length > 0 ? parentId : undefined;
};

/**
 * An aborted proposal cancels its gate. The workflows waiting on that gate then fail with
 * this error, each passing it on to its parent.
 */
const isCancelledGate = (execution: AttributableExecution): boolean =>
  execution.error?.message?.startsWith(CANCELLED_CHILD_MESSAGE) === true;

/**
 * The catalog Worker that owns this failure.
 * A failed catalog Worker counts on its own. A child counts only when walking
 * `parentWorkflowExecutionId` reaches one. Action workflows and cancelled gates are
 * not scans, and a manual run that never reaches a catalog Worker is skipped.
 */
export const attributeFailedExecution = async (
  execution: AttributableExecution,
  loadExecution: LoadExecution
): Promise<string | undefined> => {
  const definitionId = definitionIdOf(execution);
  if (isActionWorkflowId(definitionId) || isCancelledGate(execution)) {
    return undefined;
  }
  if (isCatalogWorkerId(definitionId)) {
    return definitionId;
  }
  if (execution.triggeredBy !== WORKFLOW_STEP_TRIGGER) {
    return undefined;
  }

  const seen = new Set<string>();
  if (execution.id) {
    seen.add(execution.id);
  }
  let current = execution;

  for (let hop = 0; hop < SCAN_FAILURE_MAX_PARENT_HOPS; hop++) {
    let parentId = parentExecutionIdOf(current);
    if (!parentId && current.id) {
      const loaded = await loadExecution(current.id);
      parentId = loaded ? parentExecutionIdOf(loaded) : undefined;
    }
    if (!parentId || seen.has(parentId)) {
      return undefined;
    }
    seen.add(parentId);

    const parent = await loadExecution(parentId);
    if (!parent) {
      return undefined;
    }
    const parentDefinitionId = definitionIdOf(parent);
    if (isCatalogWorkerId(parentDefinitionId)) {
      return parentDefinitionId;
    }
    if (parent.triggeredBy !== WORKFLOW_STEP_TRIGGER) {
      return undefined;
    }
    current = parent;
  }

  return undefined;
};

const laterOf = (current: string | undefined, candidate: string): string =>
  !current || Date.parse(candidate) > Date.parse(current) ? candidate : current;

/** Folds failed executions onto distinct catalog Workers, in catalog order. */
export const foldFailedExecutions = async (
  executions: FailedExecutionPage['results'],
  loadExecution: LoadExecution,
  spaceId: string
): Promise<ScanFailuresResponse> => {
  const attributed = await pMap(
    executions,
    (execution) => attributeFailedExecution(execution, loadExecution),
    { concurrency: SCAN_FAILURE_ATTRIBUTION_CONCURRENCY }
  );
  const latestByWorker = new Map<string, { lastFailedAt: string; workflowId: string }>();
  let lastFailedAt: string | undefined;

  executions.forEach((execution, index) => {
    const { finishedAt } = execution;
    if (!finishedAt) {
      return;
    }
    lastFailedAt = laterOf(lastFailedAt, finishedAt);
    const workerId = attributed[index];
    if (!workerId) {
      return;
    }
    const latest = latestByWorker.get(workerId);
    if (latest && laterOf(latest.lastFailedAt, finishedAt) === latest.lastFailedAt) {
      return;
    }
    // Link to the workflow that failed, which is a child when the Worker went on past it.
    latestByWorker.set(workerId, {
      lastFailedAt: finishedAt,
      workflowId: execution.workflowId || `${workerId}-${spaceId}`,
    });
  });

  const workers = SYSTEM_SECURITY_WORKER_CATALOG.flatMap((entry) => {
    const latest = latestByWorker.get(entry.id);
    return latest ? [{ workerId: entry.id, watchId: entry.watchId, ...latest }] : [];
  });

  return { workers, unknown: false, lastFailedAt: lastFailedAt ?? null };
};

export const collectScanFailures = async (
  searchPage: (page: number) => Promise<FailedExecutionPage>,
  loadExecution: LoadExecution,
  spaceId: string
): Promise<ScanFailuresResponse> => {
  const executions: FailedExecutionPage['results'] = [];
  let incomplete = false;

  for (let page = 1; page <= SCAN_FAILURE_MAX_PAGES; page++) {
    const { results, total } = await searchPage(page);
    executions.push(...results);

    // The same definition can be started by different Workers, so a definition
    // id on an earlier page does not mean later pages can be skipped.
    const coveredTheWindow =
      results.length === 0 ||
      results.length < SCAN_FAILURE_PAGE_SIZE ||
      page * SCAN_FAILURE_PAGE_SIZE >= total;

    if (coveredTheWindow) {
      break;
    }
    if (page === SCAN_FAILURE_MAX_PAGES) {
      incomplete = true;
    }
  }

  const folded = await foldFailedExecutions(executions, loadExecution, spaceId);
  return incomplete ? { ...folded, unknown: true } : folded;
};

export class ScanFailuresService {
  constructor(
    private readonly executions: FailedExecutionSearch | undefined,
    private readonly logger: Logger
  ) {}

  async list(request: KibanaRequest, spaceId: string): Promise<ScanFailuresResponse> {
    const executions = this.executions;
    if (!executions) {
      this.logger.warn('Scan failure query skipped because workflows management is unavailable');
      return EMPTY_SCAN_FAILURES;
    }

    const pendingLoads = new Map<string, Promise<WorkflowExecutionDto | null>>();
    let lookupFailed = false;
    const loadExecution = (executionId: string) => {
      const pending = pendingLoads.get(executionId);
      if (pending) {
        return pending;
      }
      const next = executions.getWorkflowExecution(executionId, spaceId, request).catch(() => {
        // A missing parent is null. A thrown lookup is not, or one failed child
        // would make the other Workers look like the complete set.
        lookupFailed = true;
        return null;
      });
      pendingLoads.set(executionId, next);
      return next;
    };

    try {
      const failures = await collectScanFailures(
        (page) =>
          executions.searchFailedManagedExecutions(
            { page, size: SCAN_FAILURE_PAGE_SIZE },
            spaceId,
            request
          ),
        loadExecution,
        spaceId
      );
      const stillFailing = await this.dropRecovered(failures, executions, request, spaceId);
      return lookupFailed ? { ...stillFailing, unknown: true } : stillFailing;
    } catch (error) {
      this.logger.warn(
        `Scan failure query failed: ${error instanceof Error ? error.message : String(error)}`
      );
      return EMPTY_SCAN_FAILURES;
    }
  }

  /**
   * A Worker recovered when the newest run of the workflow that failed completed. A failed or
   * running newest run, or a lookup that throws, keeps the Worker listed.
   */
  private async dropRecovered(
    failures: ScanFailuresResponse,
    executions: FailedExecutionSearch,
    request: KibanaRequest,
    spaceId: string
  ): Promise<ScanFailuresResponse> {
    const recovered = await pMap(
      failures.workers,
      async ({ workflowId }) => {
        try {
          const latest = await executions.getLatestWorkflowExecution(workflowId, spaceId, request);
          return latest?.status === ExecutionStatus.COMPLETED;
        } catch (error) {
          this.logger.warn(
            `Latest execution lookup failed: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
          return false;
        }
      },
      { concurrency: SCAN_FAILURE_ATTRIBUTION_CONCURRENCY }
    );

    return { ...failures, workers: failures.workers.filter((_, index) => !recovered[index]) };
  }
}
