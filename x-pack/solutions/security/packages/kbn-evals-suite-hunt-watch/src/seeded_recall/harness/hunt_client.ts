/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient } from '@kbn/kbn-client';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  ConcurrencySlotOccupyingExecutionStatuses,
  TerminalExecutionStatuses,
} from '@kbn/workflows';
import type { CandidateSkipReason } from '@kbn/alertzero-common';
import type { CoordinatorRun } from '../types';
import { spacePath } from '../../kibana_api';
import { huntWatchSpaceId } from './space';
import { nestDottedKeys } from './nest_document';
import { isCoordinatorResult, wireToCoordinatorRun } from './wire_adapter';
import { SweepNotRunError } from './sweep_not_run_error';

const WORKFLOWS_API_VERSION = '2023-10-31';
const ALERTZERO_API_VERSION = '1';

/** The index the ingest route writes to (security_solution threat_intel constants). */
const THREAT_REPORTS_INDEX = '.kibana-threat-reports';

const INGEST_THREAT_REPORT_URL = '/internal/threat_intel/ingest_threat_report';
const HUNT_EXECUTE_WORKFLOW_ID = 'system-security-hunt-execute';
const CANDIDATES_URL = '/internal/alertzero/hunt/candidates';
// Space-scoped, like the workflows routes below: the ingest route stamps the
// report with the active space, candidates and the Worker act on the active
// space, and the triggered workflow is the per-space `<managed id>-<spaceId>` one.
const inSpace = (path: string) => spacePath(huntWatchSpaceId(), path);
const REPORT_IDS_CAP = 10; // candidates_route.gen.ts: report_ids max 10
// The coordinator run is async (hunt.yaml): `run_hunt_coordinator` returns only
// a run envelope and the body arrives via this step's completed attachment read.
const READ_HUNT_RESULT_STEP_ID = 'read_hunt_result';
const MAX_TRIGGER_ATTEMPTS = 3;
const MAX_REASON_LENGTH = 300;
/** Shared by all sweeps of one run; see HUNT_WATCH_TIMEOUT_MS for how they add up. */
export const SLOT_WAIT_BUDGET_MS = 20 * 60_000;
export const SWEEP_BUDGET_MS = 80 * 60_000;

export interface HuntWatchClientOptions {
  huntWorkerWorkflowId: string;
  /**
   * Used to `_refresh` the reports index before each candidates call: the
   * ingest route is a plain `op_type: create` index op and never refreshes,
   * so a fresh id can otherwise come back `not_found`.
   */
  esClient: ReportsIndexClient;
  /** Sweep poll bounds; one sweep runs up to 10 hunts with model calls. */
  maxWaitMs?: number;
  pollIntervalMs?: number;
  /** Total wait, over all sweeps, for other Worker sweeps to release the single slot. */
  slotWaitBudgetMs?: number;
  /** Total time for all sweeps, from the first one; no sweep is triggered after it. */
  sweepBudgetMs?: number;
}

export interface IngestedReport {
  reportId: string;
}

export interface CandidatesResponse {
  ids: string[];
  /**
   * Wire enum (candidates_route.gen.ts). On the manual named-id path only
   * not_found / not_usable / open_proposal can appear: the named path lifts
   * the hunt-once gate, so already_hunted is scheduled-path only.
   */
  skipped: Array<{ id: string; reason: CandidateSkipReason }>;
}

/**
 * The per-batch candidates control (design v6 §4a): `ids` must equal the
 * requested batch as a SET — same length, no duplicates, no foreign ids. A
 * same-length response with a duplicate or a foreign id is a violation even
 * though the counts match.
 */
export const candidatesMatchBatch = (
  batch: readonly string[],
  response: Pick<CandidatesResponse, 'ids' | 'skipped'>
): boolean => {
  if (response.skipped.length > 0) return false;
  if (response.ids.length !== batch.length) return false;
  const wanted = new Set(batch);
  const seen = new Set<string>();
  for (const id of response.ids) {
    if (!wanted.has(id) || seen.has(id)) return false;
    seen.add(id);
  }
  return true;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

// The engine's own terminal set (completed/failed/cancelled/skipped/timed_out).
// A hand-written list drifted from it once and made every sweep wait out its deadline.
const TERMINAL_STATUSES = new Set<string>(TerminalExecutionStatuses);

export const isTerminal = (status: string | undefined): boolean =>
  status !== undefined && TERMINAL_STATUSES.has(status);

/**
 * The coordinator body from the hunt child's poll loop. `read_hunt_result`
 * runs once per iteration and only the `completed` read carries `data.result`;
 * a `failed` read carries `data.error` instead, and a run that never finished
 * has no completed read at all — both yield `undefined`, same as a coordinator
 * that was never started.
 */
export const readHuntResultOutput = (steps: readonly unknown[]): unknown => {
  for (const step of steps) {
    if (isRecord(step) && step.stepId === READ_HUNT_RESULT_STEP_ID) {
      const output = isRecord(step.output) ? step.output : undefined;
      const data = output !== undefined && isRecord(output.data) ? output.data : undefined;
      if (data !== undefined && data.state === 'completed' && isRecord(data.result)) {
        return data.result;
      }
    }
  }
  return undefined;
};

const stepsOf = (execution: Record<string, unknown>): unknown[] =>
  Array.isArray(execution.stepExecutions) ? execution.stepExecutions : [];

const describeSteps = (steps: readonly unknown[]): string =>
  steps
    .filter(isRecord)
    .map((step) => `${String(step.stepId)}:${String(step.status)}`)
    .join(', ') || 'none';

export const redactCredentials = (text: string): string =>
  text
    .replace(/\b(ApiKey|Bearer|Basic)\s+(\\?["']?)[\w+/=.-]+/gi, '$1 $2REDACTED')
    .replace(
      /(\b(?:api[_-]?key|password)(?:\\?["'])?\s*[:=]\s*)(\\"(?:(?!\\")[\s\S])*\\"|"[^"]*"|'[^']*'|[^\s"',&}]+)/gi,
      '$1REDACTED'
    )
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/?#]*@/gi, '$1REDACTED@')
    .slice(0, MAX_REASON_LENGTH);

/** Why a hunt execution has no readable coordinator result. */
const noResultReason = (execution: Record<string, unknown>): string => {
  const steps = stepsOf(execution).filter(isRecord);
  const reads = steps
    .filter((step) => step.stepId === READ_HUNT_RESULT_STEP_ID)
    .map((step) => (isRecord(step.output) ? step.output.data : undefined))
    .filter(isRecord);
  const error = [execution.error, ...steps.map((s) => s.error), ...reads.map((r) => r.error)].find(
    Boolean
  );
  if (error !== undefined) {
    const message = isRecord(error) ? (error.message ?? error.type) : error;
    return redactCredentials(String(message));
  }
  if (reads.length === 0) return `${READ_HUNT_RESULT_STEP_ID} never ran`;
  return `${READ_HUNT_RESULT_STEP_ID} left no usable result (last state: ${String(
    reads[reads.length - 1].state
  )})`;
};

/** The ES calls the client makes: refresh the reports index, delete the reports it ingested. */
export interface ReportsIndexClient {
  indices: { refresh: (params: { index: string }) => Promise<unknown> };
  deleteByQuery: (params: {
    index: string;
    query: { ids: { values: string[] } };
    refresh: boolean;
    conflicts: 'proceed';
    ignore_unavailable: boolean;
  }) => Promise<unknown>;
}

/**
 * Drives the Hunt Watch SUT over production HTTP routes (design v1 §4, v6
 * §4a): report ingest through `/internal/threat_intel/ingest_threat_report`
 * (ES mints the id; `op_type: create`), the candidates route for the
 * per-batch selection assertion, and the Worker manual trigger with
 * `reportIds`, polling the sweep to a terminal status and reading each hunt's
 * coordinator body via readHuntResultOutput of the
 * `system-security-hunt-execute` child execution (never the execution-level
 * output — the context.output trap).
 */
export class HuntWatchClient {
  constructor(
    private readonly kbnClient: KbnClient,
    private readonly log: ToolingLog,
    private readonly options: HuntWatchClientOptions
  ) {}

  /** Ingests one report through the production route; ES mints the id. */
  async ingestThreatReport(document: Record<string, unknown>): Promise<IngestedReport> {
    const response = await this.kbnClient.request<{ reportId: string }>({
      path: inSpace(INGEST_THREAT_REPORT_URL),
      method: 'POST',
      headers: {
        'elastic-api-version': ALERTZERO_API_VERSION,
        'x-elastic-internal-origin': 'Kibana',
        'kbn-xsrf': 'true',
      },
      body: { document: nestDottedKeys(document) },
    });
    return { reportId: response.data.reportId };
  }

  /**
   * Deletes reports this run ingested. The ingest route has no delete
   * counterpart, so cleanup goes to the reports index directly, by the
   * ES-minted ids only (other suites' reports on a shared stack survive).
   */
  async deleteReports(reportIds: readonly string[]): Promise<void> {
    if (reportIds.length === 0) return;
    await this.options.esClient.deleteByQuery({
      index: THREAT_REPORTS_INDEX,
      query: { ids: { values: [...reportIds] } },
      refresh: true,
      conflicts: 'proceed',
      ignore_unavailable: true,
    });
  }

  /**
   * `POST /internal/alertzero/hunt/candidates` with named `report_ids`, after
   * an explicit `_refresh` of the reports index (the ingest route never
   * refreshes). Per design v6 §4a the caller asserts `ids` equals the batch
   * and `skipped` is empty; this returns the raw response so the assertion
   * lives in the harness where its failure names the INVALID reason.
   */
  async selectCandidates(reportIds: string[]): Promise<CandidatesResponse> {
    await this.options.esClient.indices.refresh({ index: THREAT_REPORTS_INDEX });
    const response = await this.kbnClient.request<{
      ids: string[];
      skipped: Array<{ id: string; reason: CandidateSkipReason }>;
    }>({
      path: inSpace(CANDIDATES_URL),
      method: 'POST',
      headers: {
        'elastic-api-version': ALERTZERO_API_VERSION,
        'x-elastic-internal-origin': 'Kibana',
        'kbn-xsrf': 'true',
      },
      body: { report_ids: reportIds, limit: REPORT_IDS_CAP },
    });
    return response.data;
  }

  private slotWaitedMs = 0;
  private sweepDeadline?: number;
  /** Set once a budget is gone: nothing more is triggered, and this is why. */
  private stopReason?: string;

  /**
   * Triggers the Hunt Worker manually with `reportIds` (batches of 10, the
   * route cap), polls each sweep to a terminal status, and returns the
   * coordinator output per report id, read from the read_hunt_result step
   * output of the child executions (the coordinator run itself is async). A
   * per-batch candidates violation is
   * surfaced as `invalidBatches` — it is an INVALID cell, never a skip.
   */
  async runHunts(
    reportIds: string[],
    {
      onCandidates,
    }: { onCandidates?: (batch: string[], response: CandidatesResponse) => void } = {}
  ): Promise<{
    runs: Map<string, CoordinatorRun>;
    /** Investigation conversation id per report, kept even when the hunt left no output. */
    conversationIds: Map<string, string>;
    invalidBatches: Array<{ batch: string[]; response: CandidatesResponse }>;
    /**
     * Terminal status of the sweep that covered each report. A report without a
     * run whose sweep did not end `completed` (skipped by the concurrency gate,
     * failed, cancelled, timed out) was never hunted — not a parse problem.
     */
    sweepStatusByReport: Map<string, string>;
    /** Why a report was never hunted to the end: no slot, dropped, or out of time. */
    failureByReport: Map<string, string>;
  }> {
    const failureByReport = new Map<string, string>();
    const runs = new Map<string, CoordinatorRun>();
    const conversationIds = new Map<string, string>();
    const sweepStatusByReport = new Map<string, string>();
    const invalidBatches: Array<{ batch: string[]; response: CandidatesResponse }> = [];

    // Serialized: the Worker's concurrency is `strategy: drop, max: 1`, so a
    // second sweep while one runs is silently dropped, not queued.
    for (let i = 0; i < reportIds.length; i += REPORT_IDS_CAP) {
      const batch = reportIds.slice(i, i + REPORT_IDS_CAP);
      const hunted = await this.huntBatch(batch, onCandidates);
      if ('failure' in hunted) {
        this.log.warning(`[hunt-watch] ${batch.length} reports not hunted: ${hunted.failure}`);
        for (const reportId of batch) failureByReport.set(reportId, hunted.failure);
      } else if ('rejected' in hunted) {
        invalidBatches.push({ batch, response: hunted.rejected });
      } else {
        for (const [reportId, run] of hunted.runs) runs.set(reportId, run);
        for (const [reportId, id] of hunted.conversationIds) conversationIds.set(reportId, id);
        for (const reportId of batch) sweepStatusByReport.set(reportId, hunted.status);
      }
    }

    return { runs, conversationIds, invalidBatches, sweepStatusByReport, failureByReport };
  }

  private async huntBatch(
    batch: string[],
    onCandidates?: (batch: string[], response: CandidatesResponse) => void
  ): Promise<
    | { failure: string }
    | { rejected: CandidatesResponse }
    | Awaited<ReturnType<HuntWatchClient['readSweepCoordinatorOutputs']>>
  > {
    if (this.stopReason !== undefined) return { failure: this.stopReason };
    const candidates = await this.selectCandidates(batch);
    onCandidates?.(batch, candidates);
    if (!candidatesMatchBatch(batch, candidates)) return { rejected: candidates };
    try {
      const { executionId, execution } = await this.runSweep(batch);
      return await this.readSweepCoordinatorOutputs(executionId, execution, batch);
    } catch (error) {
      if (!(error instanceof SweepNotRunError)) throw error;
      return { failure: error.message };
    }
  }

  /**
   * Triggers one sweep once no other holds the Worker's slot, and waits for it.
   * A schedule that fires between the check and the trigger still wins the slot;
   * the engine then marks ours `skipped`, so wait and trigger again.
   */
  private async runSweep(
    reportIds: string[]
  ): Promise<{ executionId: string; execution: Record<string, unknown> }> {
    let executionId = '';
    for (let attempt = 1; attempt <= MAX_TRIGGER_ATTEMPTS; attempt++) {
      await this.waitForFreeSlot();
      ({ executionId } = await this.triggerSweep(reportIds));
      const execution = await this.waitForSweep(executionId);
      if (execution.status !== 'skipped') return { executionId, execution };
      this.log.warning(
        `[hunt-watch] sweep ${executionId} was dropped by the Worker's concurrency limit (attempt ${attempt}/${MAX_TRIGGER_ATTEMPTS})`
      );
    }
    throw new SweepNotRunError(
      `[hunt-watch] sweep ${executionId} was dropped by the Worker's concurrency limit, as were all ${MAX_TRIGGER_ATTEMPTS} triggers; nothing was hunted`
    );
  }

  private stop(reason: string): SweepNotRunError {
    this.stopReason = reason;
    return new SweepNotRunError(reason);
  }

  private remainingSweepMs(): number {
    this.sweepDeadline ??= Date.now() + (this.options.sweepBudgetMs ?? SWEEP_BUDGET_MS);
    return this.sweepDeadline - Date.now();
  }

  /** Waits for running Worker sweeps (the schedule fires on enable) without cancelling them. */
  private async waitForFreeSlot(): Promise<void> {
    const budgetMs = this.options.slotWaitBudgetMs ?? SLOT_WAIT_BUDGET_MS;
    const sweepMs = this.remainingSweepMs();
    if (sweepMs <= 0) {
      throw this.stop('[hunt-watch] the sweep time budget is used up');
    }
    const started = Date.now();
    const deadline = started + Math.min(budgetMs - this.slotWaitedMs, sweepMs);
    let announced = false;
    for (;;) {
      const response = await this.kbnClient.request<{ results: Array<{ id: string }> }>({
        path: inSpace(
          `/api/workflows/workflow/${encodeURIComponent(
            this.options.huntWorkerWorkflowId
          )}/executions`
        ),
        method: 'GET',
        headers: { 'elastic-api-version': WORKFLOWS_API_VERSION },
        query: { statuses: [...ConcurrencySlotOccupyingExecutionStatuses], size: 100 },
      });
      const holders = response.data.results.map(({ id }) => id).join(', ');
      if (holders === '') {
        // The free-slot read itself is not waiting.
        if (announced) this.slotWaitedMs += Date.now() - started;
        return;
      }
      if (Date.now() >= deadline) {
        throw this.stop(
          `[hunt-watch] Worker executions [${holders}] still hold the concurrency slot and the ${budgetMs}ms slot-wait budget (or the sweep time budget) is used up`
        );
      }
      if (!announced) {
        this.log.info(`[hunt-watch] waiting for Worker sweep(s) ${holders} to finish`);
        announced = true;
      }
      await sleep(this.options.pollIntervalMs ?? 10_000);
    }
  }

  /** Manual Worker trigger with reportIds: the bypass path (design v1 §4). */
  private async triggerSweep(reportIds: string[]): Promise<{ executionId: string }> {
    const response = await this.kbnClient.request<{ workflowExecutionId: string }>({
      path: inSpace(
        `/api/workflows/workflow/${encodeURIComponent(this.options.huntWorkerWorkflowId)}/run`
      ),
      method: 'POST',
      headers: {
        'elastic-api-version': WORKFLOWS_API_VERSION,
        'kbn-xsrf': 'true',
      },
      body: { inputs: { reportIds } },
    });
    const executionId = response.data.workflowExecutionId;
    this.log.info(`[hunt-watch] Worker sweep ${executionId} over ${reportIds.length} reports`);
    return { executionId };
  }

  /**
   * Polls one sweep to a terminal status (runs are hunts, minutes each).
   * Cancels the sweep and throws at the deadline: a sweep that never finished has
   * no trustworthy children, so the caller must see a failure rather than an empty
   * result, and left running it would keep the slot from the next one.
   */
  private async waitForSweep(executionId: string): Promise<Record<string, unknown>> {
    const maxWaitMs = this.options.maxWaitMs ?? 30 * 60_000;
    const remainingMs = this.remainingSweepMs();
    const deadline = Date.now() + Math.min(maxWaitMs, remainingMs);
    const pollIntervalMs = this.options.pollIntervalMs ?? 10_000;
    let lastStatus: string | undefined;
    while (Date.now() < deadline) {
      const execution = await this.getExecution(executionId, {});
      lastStatus = typeof execution.status === 'string' ? execution.status : undefined;
      if (isTerminal(lastStatus)) {
        return execution;
      }
      await sleep(pollIntervalMs);
    }
    await this.cancelSweep(executionId);
    const reason = `[hunt-watch] sweep ${executionId} did not reach a terminal status before the deadline (last status: ${lastStatus})`;
    if (remainingMs <= maxWaitMs) {
      throw this.stop(`${reason}; the sweep time budget is used up`);
    }
    throw new SweepNotRunError(reason);
  }

  /**
   * Frees the slot; the engine cancels the sweep's child workflows with it. Hunts
   * already started still finish, with their remaining model calls, because the hunt
   * route runs them detached. A failed cancel is only logged: `waitForFreeSlot` still
   * guards the next trigger.
   */
  private async cancelSweep(executionId: string): Promise<void> {
    try {
      await this.kbnClient.request({
        path: inSpace(`/api/workflows/executions/${encodeURIComponent(executionId)}/cancel`),
        method: 'POST',
        headers: { 'elastic-api-version': WORKFLOWS_API_VERSION, 'kbn-xsrf': 'true' },
      });
      this.log.warning(`[hunt-watch] cancelled sweep ${executionId}: it ran out of time`);
    } catch (error) {
      this.log.warning(
        `[hunt-watch] cancelling sweep ${executionId} failed: ${redactCredentials(String(error))}`
      );
    }
  }

  /** `GET /api/workflows/executions/{id}`; `includeInput`/`includeOutput` gate the step `input`/`output` fields. */
  private async getExecution(
    executionId: string,
    flags: { includeInput?: boolean; includeOutput?: boolean }
  ): Promise<Record<string, unknown>> {
    const response = await this.kbnClient.request<Record<string, unknown>>({
      path: inSpace(`/api/workflows/executions/${encodeURIComponent(executionId)}`),
      method: 'GET',
      headers: { 'elastic-api-version': WORKFLOWS_API_VERSION },
      query: flags,
    });
    return response.data;
  }

  /**
   * Reads the coordinator output per report from the sweep's child
   * executions. `GET .../children` returns a summary only (step `input` and
   * `output` are excluded server-side and the child `context` is absent), so
   * each hunt child is fetched individually with `includeInput` and
   * `includeOutput`. The coordinator run is async: `run_hunt_coordinator`
   * returns only a run envelope and the body is read back by the
   * `read_hunt_result` step; the report id is the child's
   * `context.inputs.reportId` (passed by the Worker as
   * `reportId: "{{ foreach.item }}"`). The child's
   * `context.inputs.investigationConversationId` is returned per report, with
   * or without an output.
   *
   * A child with no readable coordinator output is absent from the returned
   * map; the caller records that report as INVALID.
   */
  private async readSweepCoordinatorOutputs(
    sweepExecutionId: string,
    sweep: Record<string, unknown>,
    reportIds: readonly string[]
  ): Promise<{
    runs: Map<string, CoordinatorRun>;
    conversationIds: Map<string, string>;
    status: string;
  }> {
    const status = typeof sweep.status === 'string' ? sweep.status : 'unknown';
    const runs = new Map<string, CoordinatorRun>();
    const conversationIds = new Map<string, string>();

    const childrenResponse = await this.kbnClient.request<Array<Record<string, unknown>>>({
      path: inSpace(`/api/workflows/executions/${encodeURIComponent(sweepExecutionId)}/children`),
      method: 'GET',
      headers: { 'elastic-api-version': WORKFLOWS_API_VERSION },
    });

    const huntChildren = childrenResponse.data.filter(
      (c): c is { executionId: string } & Record<string, unknown> =>
        c.workflowId === HUNT_EXECUTE_WORKFLOW_ID && typeof c.executionId === 'string'
    );
    const noResult = new Map<string, string>();
    for (const child of huntChildren) {
      const execution = await this.getExecution(child.executionId, {
        includeInput: true,
        includeOutput: true,
      });
      const context = isRecord(execution.context) ? execution.context : undefined;
      const inputs = isRecord(context?.inputs) ? context?.inputs : undefined;
      const reportId = typeof inputs?.reportId === 'string' ? inputs.reportId : undefined;
      const conversationId =
        typeof inputs?.investigationConversationId === 'string'
          ? inputs.investigationConversationId
          : undefined;
      if (reportId !== undefined && conversationId) conversationIds.set(reportId, conversationId);
      const steps = stepsOf(execution);
      const output = readHuntResultOutput(steps);
      if (reportId !== undefined && isCoordinatorResult(output)) {
        runs.set(reportId, wireToCoordinatorRun(output));
      } else if (reportId !== undefined) {
        noResult.set(
          reportId,
          `hunt ${child.executionId} (${String(execution.status)}), steps [${describeSteps(
            steps
          )}], reason: ${noResultReason(execution)}`
        );
      }
    }
    for (const reportId of reportIds.filter((id) => !runs.has(id))) {
      this.log.warning(
        `[hunt-watch] no result for report ${reportId}: sweep ${sweepExecutionId} (${status}), ${
          noResult.get(reportId) ??
          `no hunt execution for this report, sweep steps [${describeSteps(stepsOf(sweep))}]`
        }`
      );
    }
    return { runs, conversationIds, status };
  }
}
