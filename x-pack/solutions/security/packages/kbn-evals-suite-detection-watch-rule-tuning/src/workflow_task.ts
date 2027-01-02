/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';
import type { HttpHandler } from '@kbn/core/public';
import {
  TerminalExecutionStatuses,
  NonTerminalExecutionStatuses,
  ExecutionStatus,
  type WorkflowExecutionDto,
  type WorkflowExecutionListDto,
  type WorkflowExecutionListItemDto,
  type WorkflowStepExecutionDto,
} from '@kbn/workflows';
import {
  ALERTS_INDEX,
  DIAGNOSE_STEP_ID,
  REVIEW_INVESTIGATION_CONVERSATION_KEY,
  REVIEW_INVESTIGATION_STEP_ID,
  RULE_TUNING_WORKER_WORKFLOW_ID,
  RULE_TUNING_REVIEW_WORKFLOW_ID,
  WORKER_DISPATCH_STEP_ID,
  WORKER_FAILED_OUTPUT_STEP_ID,
  WORKER_OUTPUT_STEP_ID,
  WORKFLOWS_API_VERSION,
  type ChangeType,
} from './constants';
import { bindRuleTuningWorker } from './worker_identity';

/**
 * The `ai.agent` step (diagnose_rule) whose structured output we grade. Matched on
 * `stepType` so the harness survives step renames in the workflow definition.
 */
const AGENT_STEP_TYPE = 'ai.agent';

/** One item of the `exception` branch's `exception_entries` (see the item union in the yaml). */
export interface ExceptionEntry {
  field: string;
  operator: string;
  /** Required by the is / is_not / matches / does_not_match operators. */
  value?: string;
  /** Required by the is_one_of / is_not_one_of operators. */
  values?: string[];
}

/**
 * Structured output the diagnose step is schema-constrained to return. The review
 * workflow declares a root `oneOf` of six const-branched objects, so only the fields of the emitted
 * branch are populated: `exception` carries `exception_entries`, `query`
 * carries `proposed_query`, `risk_score` carries `proposed_risk_score` +
 * `proposed_severity`, `threshold` carries the three proposed_threshold_* fields,
 * `schedule` carries `proposed_interval` + `proposed_from`, and `manual` carries
 * nothing but the shared proposal-text fields.
 */
export interface RuleTuningProposal {
  change_type?: ChangeType;
  summary?: string;
  /** Shared proposal-card fields the workflow requires on every branch. */
  title?: string;
  fp_pattern?: string;
  reasoning?: string;
  confidence?: string;
  exception_name?: string;
  exception_entries?: ExceptionEntry[];
  proposed_query?: string;
  proposed_risk_score?: number;
  proposed_severity?: string;
  /** `threshold` branch: minimum count. */
  proposed_threshold_value?: number;
  /** `threshold` branch: grouping fields (the rule's current threshold.field). */
  proposed_threshold_field?: string[];
  /** `threshold` branch: cardinality limits, or [] when the rule has none. */
  proposed_threshold_cardinality?: Array<{ field: string; value: number }>;
  /** `schedule` branch: both fields are always populated (the patch is atomic). */
  proposed_interval?: string;
  proposed_from?: string;
}

/** Verdict graded by the suite's evaluators: the diagnose proposal plus run metadata. */
export interface RuleTuningVerdict extends RuleTuningProposal {
  executionId: string;
  executionStatus: ExecutionStatus;
  /**
   * Review execution's trace id. Stage-1 join key for the trace-based
   * evaluators (src/evaluators/tool_routing.ts): the tuning review runs as its
   * own workflow execution, so its agent spans hang under this root span, not
   * under the worker sweep's.
   */
  traceId?: string;
  /**
   * The review's step executions. Carries the diagnose step's output, whose
   * persisted `conversation_id` is the stage-2 join key — Agent Builder can fork
   * its own root trace for the step's conversation, which leaves the trace-id
   * join with zero TOOL spans.
   */
  stepExecutions?: WorkflowStepExecutionDto[];
  /** Set when the model ran and gave no valid proposal; such a run is scored 0. */
  missingProposal?: string;
  /** Set when nothing can be said about the model; every evaluator scores such a run null. */
  unmeasured?: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * What the worker's `workflow.output` step emitted (`emit_result`, or
 * `emit_failed_result` after a failed read, in tuning_sweep.yaml).
 */
export interface WorkerOutput {
  reviews_requested?: number;
  reviews_approved?: number;
  rules_applied?: number;
  harvest_failed?: boolean;
  /** Why the read failed; only on `emit_failed_result`. */
  message?: string;
}

/** The worker's emitted counters, or `undefined` when it never reached its output step. */
export const readWorkerOutput = (worker: WorkflowExecutionDto): WorkerOutput | undefined => {
  const output = worker.stepExecutions?.find(
    (step) =>
      (step.stepId === WORKER_OUTPUT_STEP_ID || step.stepId === WORKER_FAILED_OUTPUT_STEP_ID) &&
      step.output != null
  )?.output;
  return output != null && typeof output === 'object' ? (output as WorkerOutput) : undefined;
};

/**
 * A settled worker that reported `harvest_failed: true` has 0 reviews because
 * one of its reads failed, not because there was nothing to tune. Without this
 * assert the run reports "0 reviews requested" and the stack defect (a
 * missing/unmapped alerts index, an ES|QL query that no longer validates) is
 * invisible downstream.
 */
export const assertHarvestSucceeded = (worker: WorkflowExecutionDto): WorkerOutput | undefined => {
  const output = readWorkerOutput(worker);
  if (output?.harvest_failed !== true) {
    return output;
  }

  throw new Error(
    `Worker execution ${worker.id} reported harvest_failed=true ` +
      `(reviews_requested=${output.reviews_requested ?? 0}), so this run has nothing to ` +
      `review. A failed read is NOT "nothing to tune"${
        output.message ? `: ${output.message}` : '.'
      } Check that ${ALERTS_INDEX} carries the unified-alerts mapping ` +
      `(src/alerts_index.ts) and that the harvest query still validates on this stack.`
  );
};

const isTerminal = (status: ExecutionStatus): boolean => TerminalExecutionStatuses.includes(status);

/** GET params shared by every executions-list poll below. */
const nonTerminalQuery = { statuses: [...NonTerminalExecutionStatuses] };

/**
 * True while a REVIEW child execution is parked on its review_tuning
 * human-approval gate.
 *
 * The gate reports `waiting_for_input`, not `waiting` — an earlier bare-string check for
 * 'waiting' alone never matched, so every run sat at the gate until the next task's
 * stale-cancel killed it and no fixture ever scored. Exported so a test pins the contract.
 */
export const isAwaitingApproval = (status: ExecutionStatus): boolean =>
  status === ExecutionStatus.WAITING_FOR_INPUT || status === ExecutionStatus.WAITING;

/** The investigation conversation a review works in; joins the review to its proposals. */
const readInvestigationConversationId = (
  stepExecutions: WorkflowStepExecutionDto[]
): string | undefined => {
  const investigation = stepExecutions.find((s) => s.stepId === REVIEW_INVESTIGATION_STEP_ID);
  return (
    investigation?.output as { [REVIEW_INVESTIGATION_CONVERSATION_KEY]?: string } | null | undefined
  )?.[REVIEW_INVESTIGATION_CONVERSATION_KEY];
};

/** `previousExecutionError` is set only on a proposal offered again after its action failed. */
interface PendingProposal {
  id: string;
  previousExecutionError?: string;
}

const listPendingProposals = async (
  fetch: HttpHandler,
  conversationId: string
): Promise<PendingProposal[]> =>
  (
    (await fetch(`/internal/proposals`, {
      method: 'GET',
      headers: { 'elastic-api-version': '1' },
      query: { conversationId, status: 'pending' },
    })) as { proposals?: PendingProposal[] }
  ).proposals ?? [];

/**
 * Nested proposal gates leave the review waiting_for_child, as do unrelated running children.
 * Only a pending proposal in this review's conversation makes that status approval-ready.
 */
export const isReviewAtApprovalGate = async ({
  fetch,
  review,
}: {
  fetch: HttpHandler;
  review: Pick<WorkflowExecutionDto, 'status' | 'stepExecutions'>;
}): Promise<boolean> => {
  if (isAwaitingApproval(review.status)) return true;
  if (review.status !== ExecutionStatus.WAITING_FOR_CHILD) return false;
  const conversationId = readInvestigationConversationId(review.stepExecutions ?? []);
  if (!conversationId) return false;
  return (await listPendingProposals(fetch, conversationId)).length > 0;
};

/**
 * Why the approved change failed to apply, when the review is offering it again. This only
 * shortens the wait, so a failed read is logged and the caller polls again.
 */
const readFailedApplyError = async (
  fetch: HttpHandler,
  log: ToolingLog,
  review: Pick<WorkflowExecutionDto, 'stepExecutions'>
): Promise<string | undefined> => {
  const conversationId = readInvestigationConversationId(review.stepExecutions ?? []);
  if (!conversationId) return undefined;
  try {
    const pending = await listPendingProposals(fetch, conversationId);
    return pending.find(({ previousExecutionError }) => previousExecutionError)
      ?.previousExecutionError;
  } catch (error) {
    log.warning(
      `Could not check whether the approved change was applied: ${redactCredentials(String(error))}`
    );
    return undefined;
  }
};

/**
 * True for the 409 approve|dismiss returns when the gate has no waiting step to claim. That is
 * both a step not queryable yet and a real double decision, so the text alone decides nothing.
 */
const isNoUnclaimedGateStep = (error: unknown): boolean =>
  /is already being decided: its gate has no unclaimed step waiting/.test(
    String((error as { message?: unknown })?.message ?? error)
  );

/** Whether the proposal is still undecided and nothing has released its gate. */
const isGateUnreleased = async (fetch: HttpHandler, proposalId: string): Promise<boolean> => {
  try {
    const { status, gateReleasedAt } = (await fetch(`/internal/proposals/${proposalId}`, {
      method: 'GET',
      headers: { 'elastic-api-version': '1' },
    })) as { status?: string; gateReleasedAt?: string };
    return status === 'pending' && gateReleasedAt === undefined;
  } catch {
    return false;
  }
};

/**
 * True for the 409 `/internal/proposals/{id}/approve|dismiss` returns while the proposal's gate
 * execution is still `running`: the proposal record is written before the gate workflow has
 * parked on its waitForInput step, so a just-listed `pending` proposal can briefly be undecidable.
 * The harness re-polls through it. Any other status (completed, cancelled, failed) is a real
 * conflict and does NOT match.
 */
export const isGateNotParkedYet = (error: unknown): boolean =>
  /is not waiting for input \(status: (running|waiting_for_child|pending)\)/.test(
    String((error as { message?: unknown })?.message ?? error)
  );

/**
 * True for executions the runtime never actually ran — dropped by a concurrency
 * group or cancelled. Scoring these 0 would report an infrastructure collision as a
 * model failure.
 */
export const neverRan = (status: ExecutionStatus): boolean =>
  status === ExecutionStatus.SKIPPED || status === ExecutionStatus.CANCELLED;

/**
 * List non-terminal executions of one workflow.
 */
const listActiveExecutions = async (
  fetch: HttpHandler,
  workflowId: string
): Promise<WorkflowExecutionListDto> =>
  (await fetch(`/api/workflows/workflow/${workflowId}/executions`, {
    method: 'GET',
    version: WORKFLOWS_API_VERSION,
    headers: { 'elastic-api-version': WORKFLOWS_API_VERSION },
    query: nonTerminalQuery,
  })) as unknown as WorkflowExecutionListDto;

/**
 * Polls until a workflow has no non-terminal executions left.
 *
 * `/executions/cancel` returns before the runtime has actually torn the executions down,
 * and both the worker and its review children are concurrency-limited — scheduling into a
 * non-drained backlog gets the new run SKIPPED, which reads downstream as a legitimate
 * 0 score.
 */
const waitForNoActiveExecutions = async ({
  fetch,
  log,
  workflowId,
  pollIntervalMs,
  timeoutMs = 60_000,
}: {
  fetch: HttpHandler;
  log: ToolingLog;
  workflowId: string;
  pollIntervalMs: number;
  timeoutMs?: number;
}): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { results = [] } = await listActiveExecutions(fetch, workflowId);
    if (results.length === 0) return;
    await sleep(pollIntervalMs);
  }
  log.warning(`Stale executions still active after ${timeoutMs}ms; scheduling anyway`);
};

const readDiagnoseStructuredOutput = (
  stepExecutions: WorkflowStepExecutionDto[]
): RuleTuningProposal | undefined => {
  const agentSteps = stepExecutions.filter(
    (step) => step.stepId === DIAGNOSE_STEP_ID && step.stepType === AGENT_STEP_TYPE
  );
  for (const step of agentSteps) {
    const output = step.output as { structured_output?: RuleTuningProposal } | null | undefined;
    if (output?.structured_output) {
      return output.structured_output;
    }
  }
  return undefined;
};

/** Replaces credentials in free text taken from an execution error before it is logged. */
export const redactCredentials = (text: string): string =>
  text
    .replace(/\b(Bearer|Basic|ApiKey)\s+[\w.~+/=-]+/gi, '$1 [redacted]')
    .replace(
      /((?:api[-_]?key|access[-_]?token|token|secret|password|authorization)["']?\s*[:=]\s*["']?)(?!(?:Bearer|Basic|ApiKey)\b)[^\s"',&}]+/gi,
      '$1[redacted]'
    )
    .replace(/\bsk-[\w-]{8,}/g, '[redacted]')
    .replace(/(\/\/)[^/\s:@]+:[^/\s@]+@/g, '$1[redacted]@');

/**
 * Errors that quote the model's own output, so throttling words in them are the model's, not the
 * provider's.
 */
const QUOTED_MODEL_OUTPUT_ERRORS = [
  /Failed parsing arguments for /i,
  /\b(MALFORMED_FUNCTION_CALL|UNEXPECTED_TOOL_CALL)\b/,
];

/**
 * Agent Builder error texts that only a model response can cause: an unusable answer, a bad
 * tool call, or no answer within the cycle budget. Anything not listed is not held against
 * the model, because connector and network errors reach the step as free text too.
 */
const MODEL_ERROR_MESSAGES = [
  /agent returned an? (empty|invalid)( structured)? response/i,
  /Error processing structured response/i,
  /exceeded its cycle budget/i,
  /called but was not available/i,
  /Tool call arguments for .+ were invalid/i,
  /tool_choice was "none" but/i,
  // The full sentence, so that a tokens-per-minute rate limit does not match.
  /Token limit reached\. Token limit is /i,
  /No tool calls found in the response/i,
  /No tool call found with name /i,
];

/**
 * A model that cannot take the rule's prompt gives no proposal for it in production either.
 * `exceed context limit` is Anthropic's text as listed in the inference plugin's
 * `convert_upstream_error.ts`; `prompt is too long` is the one in Anthropic's API docs.
 */
const CONTEXT_LENGTH_MESSAGE =
  /exceeded the model's maximum context length|Context length exceeded and no history is left|exceed context limit|prompt is too long/i;

/**
 * A throttled call says nothing about the model, whatever else its text matches (except
 * `QUOTED_MODEL_OUTPUT_ERRORS`): inference reports some throttling ("Too many tokens, please
 * wait") as a context error.
 */
const THROTTLING_MESSAGE =
  /throttl|rate.?limit|quota|per (second|minute|hour|day)|please wait|\b429\b/i;

/** The engine's text for a step deadline; a workflow deadline has a different one. */
const STEP_TIMEOUT_MESSAGE = /Step execution exceeded the configured timeout/i;

interface MissingProposalCause {
  kind: 'model' | 'unmeasured';
  reason: string;
}

/**
 * Decides whether a review without a proposal says something about the model. Only the
 * diagnose agent step can: it has to have run and then timed out, failed on a model response,
 * or stored an output without a `change_type`. A completed step with no output lost it in
 * the engine (`ExecutionIoPersistError`), so the answer is unknown.
 *
 * A step timeout is counted against the model. The step data cannot tell a slow model from a
 * provider that stopped answering, so a hung connector also lands here.
 */
export const classifyMissingProposal = (
  review: Pick<WorkflowExecutionDto, 'status' | 'stepExecutions' | 'error'>
): MissingProposalCause => {
  const steps = review.stepExecutions ?? [];
  const describe = (step: WorkflowStepExecutionDto) =>
    `${step.stepId} ${step.status}${
      step.error ? ` (${step.error.type}: ${redactCredentials(step.error.message)})` : ''
    }`;
  const unmeasured = (why: string): MissingProposalCause => ({
    kind: 'unmeasured',
    reason: `${why}. Steps: [${steps.map(describe).join(', ')}]`,
  });

  if (neverRan(review.status)) {
    return unmeasured(`the review was ${review.status}`);
  }

  const diagnose = steps.find(
    (step) => step.stepId === DIAGNOSE_STEP_ID && step.stepType === AGENT_STEP_TYPE
  );
  if (!diagnose) {
    const failed = steps.find((step) => step.error);
    return unmeasured(
      failed
        ? `the review failed before diagnosis at ${describe(failed)}`
        : `diagnose_rule did not run, so the model was not asked`
    );
  }

  if (diagnose.status === ExecutionStatus.COMPLETED && diagnose.output == null) {
    return unmeasured(
      `diagnose_rule completed but its output is missing${
        review.error ? ` (${review.error.type}: ${redactCredentials(review.error.message)})` : ''
      }`
    );
  }

  const message = diagnose.error?.message ?? '';
  const timedOut =
    diagnose.error?.type === 'TimeoutError' && STEP_TIMEOUT_MESSAGE.test(diagnose.error.message);
  const throttled = THROTTLING_MESSAGE.test(message);
  const contextExceeded = !throttled && CONTEXT_LENGTH_MESSAGE.test(message);
  if (
    diagnose.status === ExecutionStatus.COMPLETED ||
    timedOut ||
    contextExceeded ||
    QUOTED_MODEL_OUTPUT_ERRORS.some((pattern) => pattern.test(message)) ||
    (!throttled && MODEL_ERROR_MESSAGES.some((pattern) => pattern.test(message)))
  ) {
    const why = contextExceeded ? " (the model's maximum context length was exceeded)" : '';
    return {
      kind: 'model',
      reason: `the model gave no valid proposal${why}: ${describe(diagnose)}`,
    };
  }
  return unmeasured(`diagnose_rule did not return a model result: ${describe(diagnose)}`);
};

const getExecution = async (
  fetch: HttpHandler,
  executionId: string
): Promise<WorkflowExecutionDto> =>
  (await fetch(`/api/workflows/executions/${executionId}`, {
    method: 'GET',
    version: WORKFLOWS_API_VERSION,
    headers: { 'elastic-api-version': WORKFLOWS_API_VERSION },
    query: { includeOutput: true },
  })) as unknown as WorkflowExecutionDto;

/**
 * Answer one review child's gate with the given decision.
 *
 * The review does not park on a waitForApproval step of its own: its
 * `propose_tuning` arm executes `system-create-alertzero-proposal`, and THAT
 * workflow parks on the proposals plugin's human gate. The review child surfaces
 * it as `waiting_for_child`, but an external
 * `/api/workflows/executions/<id>/resume` with `{ approved }` is now REJECTED by
 * `check_decide_privileges_step` (the responder would be the workflow runner,
 * not a human). The analyst path is the proposals routes — so the harness takes
 * the same path the UI does:
 *
 *  1. read the review's `find_or_create_investigation` step output for its
 *     `investigationConversationId` (one investigation per rule, and a rule has at
 *     most one active review, so this joins the child to its own proposals),
 *  2. list that conversation's `pending` proposals (the gate may take a moment
 *     to appear after the child reports waiting — poll),
 *  3. POST `/internal/proposals/{id}/approve` or `/dismiss` — the same bridge
 *     the analyst's buttons use.
 *
 * `approved` is the arm under test: approving releases the gate's action
 * (edit-rule patch), dismissing walks it down the no-action branch, which is
 * what the approval spec's engine-side assertions observe.
 */
export const decideReviewProposal = async ({
  fetch,
  log,
  stepExecutions,
  executionId,
  approved,
  pollIntervalMs,
}: {
  fetch: HttpHandler;
  log: ToolingLog;
  stepExecutions: WorkflowStepExecutionDto[];
  executionId: string;
  approved: boolean;
  pollIntervalMs: number;
}): Promise<boolean> => {
  const conversationId = readInvestigationConversationId(stepExecutions);
  if (!conversationId) {
    throw new Error(
      `Review execution ${executionId} is waiting but carries no ` +
        `${REVIEW_INVESTIGATION_STEP_ID}.${REVIEW_INVESTIGATION_CONVERSATION_KEY} — cannot join it to its proposal. Steps: ` +
        `${stepExecutions.map((s) => s.stepId).join(', ')}`
    );
  }

  const listPending = () => listPendingProposals(fetch, conversationId);

  let proposals = await listPending();
  if (proposals.length === 0) {
    // The child reports waiting once the proposal workflow parks, but the
    // proposal record lands via its own task — poll through the gap.
    log.info(
      `No pending proposal yet for conversation ${conversationId}; retrying after ${pollIntervalMs}ms`
    );
    await sleep(pollIntervalMs);
    proposals = await listPending();
  }
  if (proposals.length === 0) {
    return false;
  }

  const proposalId = proposals[0].id;
  try {
    await fetch(
      approved
        ? `/internal/proposals/${proposalId}/approve`
        : `/internal/proposals/${proposalId}/dismiss`,
      {
        method: 'POST',
        headers: { 'elastic-api-version': '1', 'kbn-xsrf': 'true' },
        body: JSON.stringify(approved ? {} : { dismissReason: 'no_reason' }),
      }
    );
  } catch (error) {
    const retry =
      isGateNotParkedYet(error) ||
      (isNoUnclaimedGateStep(error) && (await isGateUnreleased(fetch, proposalId)));
    if (!retry) throw error;
    log.info(`Proposal ${proposalId} gate has not parked yet; retrying after ${pollIntervalMs}ms`);
    await sleep(pollIntervalMs);
    return false;
  }
  log.info(
    `${
      approved ? 'Approved' : 'Dismissed'
    } proposal ${proposalId} of review execution ${executionId}`
  );
  return true;
};

/**
 * Cancel every non-terminal execution of the worker and of its review children.
 *
 * `/executions/cancel` returns before the runtime has actually torn the executions down,
 * and both workflows are concurrency-limited — scheduling into a non-drained backlog gets a
 * new run SKIPPED, which reads downstream as a legitimate 0 score. A leftover review is
 * also not ours to decide, so both flows start from a clean slate.
 */
const cancelStaleExecutions = async ({
  fetch,
  log,
  pollIntervalMs,
  extraWorkflowIds = [],
}: {
  fetch: HttpHandler;
  log: ToolingLog;
  pollIntervalMs: number;
  /** Further workflows to drain first, e.g. the per-space worker that dispatches the sweep. */
  extraWorkflowIds?: string[];
}): Promise<void> => {
  for (const workflowId of [
    ...extraWorkflowIds,
    RULE_TUNING_WORKER_WORKFLOW_ID,
    RULE_TUNING_REVIEW_WORKFLOW_ID,
  ]) {
    const stale = await listActiveExecutions(fetch, workflowId);
    if ((stale.results ?? []).length > 0) {
      // Route cancels ALL active executions of this workflow (no body needed).
      await fetch(`/api/workflows/workflow/${workflowId}/executions/cancel`, {
        method: 'POST',
        version: WORKFLOWS_API_VERSION,
        headers: { 'elastic-api-version': WORKFLOWS_API_VERSION },
      });
      log.info(
        `Cancelled ${stale.results.length} stale non-terminal execution(s) of ${workflowId} before scheduling`
      );
      await waitForNoActiveExecutions({ fetch, log, workflowId, pollIntervalMs });
    }
  }
};

/** The sweep execution id the bound worker's `run_rule_tuning` executeAsync step emitted. */
export const findDispatchedSweepId = (dispatcher: WorkflowExecutionDto): string | undefined => {
  const step = dispatcher.stepExecutions?.find((s) => s.stepId === WORKER_DISPATCH_STEP_ID);
  const id = (step?.output as { executionId?: unknown } | null | undefined)?.executionId;
  return typeof id === 'string' ? id : undefined;
};

/**
 * Enabling the per-space worker schedules its interval task, and Task Manager makes an
 * interval task's first run due immediately, so a scheduled tick of the worker fires right
 * after the bind and dispatches a second global sweep. That sweep harvests the seeded rule too
 * and holds the review concurrency group, so the harness's own review child can be SKIPPED or a
 * second child can appear.
 *
 * Wait for that tick to show up (the worker workflow lists it with `triggeredBy: scheduled`),
 * then cancel it and everything it started, so the manual run below owns the stack. Throws if
 * the tick never appears: carrying on would leave a window where it lands mid-run.
 */
export const drainBindTick = async ({
  fetch,
  log,
  workerWorkflowId,
  pollIntervalMs,
  since,
  timeoutMs = 60_000,
}: {
  fetch: HttpHandler;
  log: ToolingLog;
  workerWorkflowId: string;
  pollIntervalMs: number;
  /** Epoch ms taken before the bind; earlier scheduled executions are not the bind's tick. */
  since: number;
  timeoutMs?: number;
}): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { results = [] } = (await fetch(
      `/api/workflows/workflow/${workerWorkflowId}/executions`,
      {
        method: 'GET',
        version: WORKFLOWS_API_VERSION,
        headers: { 'elastic-api-version': WORKFLOWS_API_VERSION },
        query: { statuses: [...TerminalExecutionStatuses, ...NonTerminalExecutionStatuses] },
      }
    )) as unknown as WorkflowExecutionListDto;
    if (
      results.some(
        (execution) =>
          execution.triggeredBy === 'scheduled' && Date.parse(execution.startedAt) >= since
      )
    ) {
      log.info(`Draining the scheduled tick that enabling ${workerWorkflowId} fired`);
      await cancelStaleExecutions({
        fetch,
        log,
        pollIntervalMs,
        extraWorkflowIds: [workerWorkflowId],
      });
      return;
    }
    await sleep(pollIntervalMs);
  }
  throw new Error(
    `Enabling ${workerWorkflowId} fired no scheduled tick within ${timeoutMs}ms, so a late one ` +
      `could still race the manual sweep`
  );
};

/** Told each execution id as soon as it is known, so a caller can cancel a run that fails. */
type OnExecution = (executionId: string) => void;

/** Cancels and forgets the given executions. A failure is logged, so it never hides another. */
export const cancelExecutions = async ({
  fetch,
  log,
  executionIds,
}: {
  fetch: HttpHandler;
  log: ToolingLog;
  executionIds: Set<string>;
}): Promise<void> => {
  for (const executionId of executionIds) {
    try {
      await fetch(`/api/workflows/executions/${encodeURIComponent(executionId)}/cancel`, {
        method: 'POST',
        version: WORKFLOWS_API_VERSION,
        headers: { 'elastic-api-version': WORKFLOWS_API_VERSION },
      });
      log.info(`Cancelled execution ${executionId}`);
    } catch (error) {
      log.warning(
        `Failed to cancel execution ${executionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }
  executionIds.clear();
};

/**
 * Start the worker sweep through the service-account-bound per-space worker. The global sweep
 * has no `run_as` of its own and its `run_review` children use `run-as-mode: inherit`,
 * so POSTing the sweep directly fails every review with "Service account
 * inheritance requires a parent executing as a service account". The bound worker passes
 * `min_fp_count: 2` (the schema floor: a 1-alert group returns `alert_ids` as a scalar and
 * fails the review's array input) through its extras settings.
 */
export const startWorkerSweep = async ({
  fetch,
  log,
  pollIntervalMs,
  onExecution,
}: {
  fetch: HttpHandler;
  log: ToolingLog;
  pollIntervalMs: number;
  onExecution?: OnExecution;
}): Promise<{ workflowExecutionId: string; startedAt: number }> => {
  const bindStartedAt = Date.now();
  const { workflowId: workerWorkflowId, enabledByBind } = await bindRuleTuningWorker(fetch);
  if (enabledByBind) {
    await drainBindTick({ fetch, log, workerWorkflowId, pollIntervalMs, since: bindStartedAt });
  }
  const startedAt = Date.now();
  const { workflowExecutionId: dispatcherId } = (await fetch(
    `/api/workflows/workflow/${workerWorkflowId}/run`,
    {
      method: 'POST',
      version: WORKFLOWS_API_VERSION,
      headers: { 'elastic-api-version': WORKFLOWS_API_VERSION },
      body: JSON.stringify({ inputs: {} }),
    }
  )) as { workflowExecutionId: string };
  onExecution?.(dispatcherId);
  log.info(`Started bound rule-tuning worker execution ${dispatcherId}`);

  const deadline = startedAt + 60_000;
  while (Date.now() < deadline) {
    const dispatcher = await getExecution(fetch, dispatcherId);
    const workflowExecutionId = findDispatchedSweepId(dispatcher);
    if (workflowExecutionId) {
      onExecution?.(workflowExecutionId);
      log.info(`Bound worker dispatched rule-tuning sweep execution ${workflowExecutionId}`);
      return { workflowExecutionId, startedAt };
    }
    if (isTerminal(dispatcher.status)) {
      throw new Error(
        `Bound rule-tuning worker ${dispatcherId} ended ${dispatcher.status} without dispatching ` +
          `the sweep: ${dispatcher.error ? JSON.stringify(dispatcher.error) : 'no error recorded'}`
      );
    }
    await sleep(pollIntervalMs);
  }
  throw new Error(`Bound rule-tuning worker ${dispatcherId} did not dispatch the sweep in 60s`);
};

/**
 * How long a settled worker may show no review child before that counts as "not harvested".
 * `run_review` is `workflow.executeAsync`: the child is persisted `pending` while the worker
 * runs, but the task runner only picks it up (and stamps `startedAt`) after the worker has
 * already completed — observed ~1-2s later, longer under load.
 */
const REVIEW_CHILD_GRACE_MS = 60_000;

/**
 * Review children this run opened (started at/after our worker run). Older reviews were
 * cancelled by `cancelStaleExecutions`, so anything newer belongs to this fixture — including
 * a child still `pending` with no `startedAt` yet, which the cancel pass would have removed
 * had it predated this run.
 *
 * A child with no `startedAt` counts only while it is non-terminal: one cancelled while still
 * `pending` (e.g. by `cancelStaleExecutions`) never gets a `startedAt`
 * and would otherwise match every later run on the stack.
 */
const findReviewChildrenSince = async (
  fetch: HttpHandler,
  startedAt: number
): Promise<WorkflowExecutionListItemDto[]> => {
  const { results = [] } = (await fetch(
    `/api/workflows/workflow/${RULE_TUNING_REVIEW_WORKFLOW_ID}/executions`,
    {
      method: 'GET',
      version: WORKFLOWS_API_VERSION,
      headers: { 'elastic-api-version': WORKFLOWS_API_VERSION },
      query: { statuses: [...TerminalExecutionStatuses, ...NonTerminalExecutionStatuses] },
    }
  )) as unknown as WorkflowExecutionListDto;
  return results.filter((r) =>
    r.startedAt ? Date.parse(r.startedAt) >= startedAt : !isTerminal(r.status)
  );
};

/** The failure text for a sweep that settled without opening a review child. */
const noReviewChildError = (
  workflowExecutionId: string,
  workerStatus: ExecutionStatus,
  workerOutput?: WorkerOutput
): Error => {
  const requested = workerOutput?.reviews_requested ?? 0;
  let cause = 'the cause is unknown, because the worker stopped before its output step.';
  if (workerOutput) {
    const reason =
      requested > 0
        ? 'the review was requested but never started.'
        : 'the seeded rule was not harvested. Check seed_fp_cluster tags/index and that the rule ' +
          'is enabled.';
    cause = `${reason} Worker emitted: harvest_failed=${String(
      workerOutput.harvest_failed
    )}, reviews_requested=${requested}.`;
  }
  return new Error(
    `Worker execution ${workflowExecutionId} settled (status: ${workerStatus}) but opened no ` +
      `review children: ${cause}`
  );
};

/**
 * The sweep's review child, or `undefined` while the sweep is still coming up.
 *
 * A just-scheduled sweep is `pending` until the runtime picks it up (seconds), and only
 * then can its harvest step open a child — so an empty child list read while the worker is
 * non-terminal is NOT evidence of a failed harvest. Treating it as one made every run of
 * the approval-gate spec fail on its first poll with `status: pending`, and the spec's own
 * `afterEach` then swept the seeded alerts before the sweep's harvest ever ran, so the
 * failure text blamed a seeding bug that did not exist. Only a SETTLED worker with no
 * child is a failure, and its cause is known only if the worker emitted its counters.
 *
 * A settled worker that requested a review gets `REVIEW_CHILD_GRACE_MS` for that child to
 * appear.
 *
 * More than one child is always fatal — it means the cancel pass missed something or the
 * stack is shared — and is reported as such rather than as a seeding problem.
 */
export const soleReviewChild = async ({
  fetch,
  workflowExecutionId,
  workerStatus,
  workerOutput,
  startedAt,
  pollIntervalMs = 2_000,
}: {
  fetch: HttpHandler;
  workflowExecutionId: string;
  workerStatus: ExecutionStatus;
  workerOutput?: WorkerOutput;
  startedAt: number;
  pollIntervalMs?: number;
}): Promise<WorkflowExecutionListItemDto | undefined> => {
  // A worker that reported zero requested reviews will never open one; don't wait for it.
  const mayStillAppear = isTerminal(workerStatus) && (workerOutput?.reviews_requested ?? 1) > 0;
  const graceDeadline = Date.now() + (mayStillAppear ? REVIEW_CHILD_GRACE_MS : 0);

  let reviewChildren = await findReviewChildrenSince(fetch, startedAt);
  while (reviewChildren.length === 0 && Date.now() < graceDeadline) {
    await sleep(pollIntervalMs);
    reviewChildren = await findReviewChildrenSince(fetch, startedAt);
  }

  if (reviewChildren.length > 1) {
    throw new Error(
      `Expected exactly 1 review child from the seeded fixture, found ${reviewChildren.length}: ` +
        `${reviewChildren.map((r) => `${r.id}@${r.status}`).join(', ')}`
    );
  }
  if (reviewChildren.length === 0) {
    if (!isTerminal(workerStatus)) {
      return undefined;
    }
    throw noReviewChildError(workflowExecutionId, workerStatus, workerOutput);
  }
  return reviewChildren[0];
};

/** The seeded fixture must fan out exactly one review; anything else poisons attribution. */
const assertSoleReviewChild = async ({
  fetch,
  workflowExecutionId,
  workerStatus,
  workerOutput,
  startedAt,
  maxWaitMs,
}: {
  fetch: HttpHandler;
  workflowExecutionId: string;
  workerStatus: ExecutionStatus;
  workerOutput?: WorkerOutput;
  startedAt: number;
  maxWaitMs: number;
}): Promise<WorkflowExecutionListItemDto> => {
  const child = await soleReviewChild({
    fetch,
    workflowExecutionId,
    workerStatus,
    workerOutput,
    startedAt,
  });
  if (!child) {
    if (!isTerminal(workerStatus)) {
      throw new Error(
        `Timed out: worker execution ${workflowExecutionId} did not finish within ${maxWaitMs}ms ` +
          `(last status: ${workerStatus}) and had opened no review child.`
      );
    }
    throw noReviewChildError(workflowExecutionId, workerStatus, workerOutput);
  }
  return child;
};

/** Names the review and why it holds no diagnose proposal. */
const describeMissingProposal = (review: WorkflowExecutionDto): string =>
  `Review execution ${review.id} (status: ${review.status}) produced no diagnose ` +
  `proposal — ${classifyMissingProposal(review).reason}`;

const readProposalOrThrow = (review: WorkflowExecutionDto): RuleTuningProposal => {
  const proposal = readDiagnoseStructuredOutput(review.stepExecutions);
  if (!proposal?.change_type) {
    throw new Error(describeMissingProposal(review));
  }
  return proposal;
};

/**
 * Runs the worker sweep, which fans out one review child per rule:
 *
 *  1. cancel stale worker+review executions (their inputs are not ours; a
 *     leftover non-terminal review also re-harvests nothing but blocks nothing
 *     — cancel anyway so the run starts from a clean slate),
 *  2. run the WORKER with min_fp_count at the schema floor so the seeded rule is harvested,
 *  3. while the worker is in flight, discover its review CHILD executions
 *     (workflow-id = review, non-terminal, started after our worker run) and
 *     auto-approve each child's waitForApproval gate exactly like the external
 *     resume URL does ({ approved: true }),
 *  4. once the worker settles, grade the diagnose_rule structured_output from
 *     the (single, seeded) review child's stepExecutions.
 */
export const runRuleTuningWorkflow = async ({
  fetch,
  log,
  maxWaitMs = 12 * 60_000,
  pollIntervalMs = 3_000,
  onExecution,
}: {
  fetch: HttpHandler;
  log: ToolingLog;
  /**
   * No connector pinning: the worker's manual-trigger schema is
   * `additionalProperties: false` with no connector input. The
   * review's ai.agent step resolves the space-default
   * connector — same contract as the merged rule-creation suite, where the
   * multi-model matrix is driven by the stack's connector configuration.
   */
  maxWaitMs?: number;
  pollIntervalMs?: number;
  onExecution?: OnExecution;
}): Promise<RuleTuningVerdict> => {
  await cancelStaleExecutions({ fetch, log, pollIntervalMs });
  const { workflowExecutionId, startedAt } = await startWorkerSweep({
    fetch,
    log,
    pollIntervalMs,
    onExecution,
  });

  const deadline = Date.now() + maxWaitMs;
  let worker: WorkflowExecutionDto | undefined;
  /** Review executions we have already approved, so a re-poll cannot double-approve. */
  const approvedReviews = new Set<string>();

  while (Date.now() < deadline) {
    worker = await getExecution(fetch, workflowExecutionId);
    if (isTerminal(worker.status)) break;

    // Discover review children parked on their approval gates and approve them.
    // Reviews are keyed `rule-tuning-review-<rule_uuid>` (max:1, drop), so an
    // un-approved review also blocks any later sweep from re-opening that rule's
    // gate — approve, don't leave parked.
    const activeReviews = await listActiveExecutions(fetch, RULE_TUNING_REVIEW_WORKFLOW_ID);
    for (const review of activeReviews.results ?? []) {
      onExecution?.(review.id);
      if (
        !approvedReviews.has(review.id) &&
        (isAwaitingApproval(review.status) || review.status === ExecutionStatus.WAITING_FOR_CHILD)
      ) {
        // Step executions carry the investigation conversation id the
        // proposals join below needs.
        const withSteps = await getExecution(fetch, review.id);
        const atGate = await isReviewAtApprovalGate({ fetch, review: withSteps });
        const decided = atGate
          ? await decideReviewProposal({
              fetch,
              log,
              stepExecutions: withSteps.stepExecutions ?? [],
              executionId: review.id,
              approved: true,
              pollIntervalMs,
            })
          : false;
        if (decided) approvedReviews.add(review.id);
      }
    }

    await sleep(pollIntervalMs);
  }

  if (!worker) {
    throw new Error(`No execution returned for worker run ${workflowExecutionId}`);
  }

  if (!isTerminal(worker.status)) {
    log.warning(
      `Worker execution ${workflowExecutionId} did not reach a terminal status within ${maxWaitMs}ms (last status: ${worker.status})`
    );
  }

  // A run the runtime never executed (skipped by concurrency, or cancelled) carries no
  // review at all. Scoring it 0 would report an infrastructure collision as a model
  // failure, so fail loudly instead — an accurate low score is only meaningful if the
  // run actually ran.
  if (neverRan(worker.status)) {
    throw new Error(
      `Worker execution ${workflowExecutionId} never ran (status: ${worker.status}) — ` +
        `concurrency collision, not a model result.`
    );
  }

  // Every branch has settled once the worker is terminal; pick the review child
  // this run created (started at/after our run) — older reviews were cancelled above.
  // `assertHarvestSucceeded` runs first: a settled sweep that reported
  // harvest_failed=true has 0 reviews because its harvest query failed, and that
  // must be reported as a failed harvest rather than as "nothing to tune".
  const workerOutput = assertHarvestSucceeded(worker);

  const reviewChild = await assertSoleReviewChild({
    fetch,
    workflowExecutionId,
    workerStatus: worker.status,
    workerOutput,
    startedAt,
    maxWaitMs,
  });
  onExecution?.(reviewChild.id);

  // The review usually starts after the worker settled, so the loop above never saw it.
  // Drive it to a terminal status, approving its gate, so the proposal read sees a finished review.
  // An approved change that fails to apply is offered again and the review parks until someone
  // answers. The diagnosis is already final by then, so stop instead of waiting for the deadline.
  let review = await getExecution(fetch, reviewChild.id);
  let failedApplyError: string | undefined;
  while (!isTerminal(review.status) && Date.now() < deadline) {
    if (approvedReviews.has(review.id)) {
      failedApplyError = await readFailedApplyError(fetch, log, review);
      if (failedApplyError) break;
    } else if (await isReviewAtApprovalGate({ fetch, review })) {
      const decided = await decideReviewProposal({
        fetch,
        log,
        stepExecutions: review.stepExecutions ?? [],
        executionId: review.id,
        approved: true,
        pollIntervalMs,
      });
      if (decided) approvedReviews.add(review.id);
    }
    await sleep(pollIntervalMs);
    review = await getExecution(fetch, reviewChild.id);
  }
  if (failedApplyError) {
    log.warning(
      `Review execution ${review.id} could not apply its approved change, so only its diagnosis ` +
        `is graded: ${redactCredentials(failedApplyError)}`
    );
  } else if (!isTerminal(review.status)) {
    log.warning(
      `Review execution ${review.id} did not reach a terminal status within ${maxWaitMs}ms (last status: ${review.status})`
    );
  }

  // A review without a proposal is returned, not thrown, so the remaining examples still run.
  const proposal = readDiagnoseStructuredOutput(review.stepExecutions);
  const missing: Partial<RuleTuningVerdict> = {};
  if (!proposal?.change_type) {
    const { kind } = classifyMissingProposal(review);
    const reason = describeMissingProposal(review);
    missing[kind === 'model' ? 'missingProposal' : 'unmeasured'] = reason;
    log.warning(reason);
  }

  return {
    ...proposal,
    ...missing,
    executionId: review.id,
    executionStatus: review.status,
    // Trace-evaluator join keys, carried out of the harness so the evaluators
    // grade THIS run's trace rather than a stack-wide aggregate:
    //   stage 1 — the review execution's own trace id;
    //   stage 2 — the diagnose step's persisted conversation_id, read from the
    //             step executions (see extractConversationId).
    traceId: review.traceId,
    stepExecutions: review.stepExecutions,
  };
};

/** A review child parked on its `waitForApproval` gate, with the proposal it is showing. */
export interface RuleTuningApprovalRequest {
  /** The worker sweep that fanned this review out (kept for diagnostics). */
  workflowExecutionId: string;
  /** The review child execution currently parked on `review_tuning`. */
  reviewExecutionId: string;
  /** The diagnose proposal the gate is waiting on a decision for. */
  proposal: RuleTuningProposal;
}

/**
 * Drive the worker until its review child PARKS on the approval gate, and stop there.
 *
 * `runRuleTuningWorkflow` answers every gate with `approved: true`, so it can only ever
 * observe the apply arm. This harness deliberately leaves the gate unanswered so a spec can
 * take both arms and assert the observable difference between them — which is the only way
 * to show the gate is load-bearing rather than decorative.
 *
 * The same seeding/harvest contract as the auto-approve path applies: exactly one review
 * child must be opened, and it must carry a diagnose proposal (there is nothing to approve
 * or reject otherwise). Every failure path throws with the state that explains it — never
 * returns a "nothing to do" and never silently skips.
 */
export const runRuleTuningToApprovalGate = async ({
  fetch,
  log,
  maxWaitMs = 15 * 60_000,
  pollIntervalMs = 5_000,
  onExecution,
}: {
  fetch: HttpHandler;
  log: ToolingLog;
  /**
   * A review has to run fetch_rule → diagnose (10m step timeout) → previews before it can
   * park, so this budget covers the whole child, not just the poll. It is not the gate's
   * own clock: the gate parks for up to 72h once reached.
   */
  maxWaitMs?: number;
  pollIntervalMs?: number;
  onExecution?: OnExecution;
}): Promise<RuleTuningApprovalRequest> => {
  await cancelStaleExecutions({ fetch, log, pollIntervalMs });
  const { workflowExecutionId, startedAt } = await startWorkerSweep({
    fetch,
    log,
    pollIntervalMs,
    onExecution,
  });

  const deadline = Date.now() + maxWaitMs;
  let lastReviewStatus: ExecutionStatus | undefined;
  let lastWorkerStatus: ExecutionStatus | undefined;

  while (Date.now() < deadline) {
    const worker = await getExecution(fetch, workflowExecutionId);
    lastWorkerStatus = worker.status;

    if (neverRan(worker.status)) {
      throw new Error(
        `Worker execution ${workflowExecutionId} never ran (status: ${worker.status}) — ` +
          `concurrency collision, not a model result.`
      );
    }

    // A settled sweep that reported harvest_failed=true has 0 reviews because its
    // harvest query failed, so fail on the cause rather than on the empty child list below.
    if (isTerminal(worker.status)) {
      assertHarvestSucceeded(worker);
    }

    // A freshly scheduled sweep has to be picked up by the runtime (and then run its
    // harvest pass) before it can open its review child, so an empty child list here is
    // only meaningful once the worker has settled — `soleReviewChild` returns undefined
    // while it is still coming up and we poll again. More than one child means the cancel
    // pass missed something or the stack is shared; that fails immediately, naming the
    // fixture rather than a later ambiguous gate.
    const child = await soleReviewChild({
      fetch,
      workflowExecutionId,
      workerStatus: worker.status,
      workerOutput: readWorkerOutput(worker),
      startedAt,
    });

    if (!child) {
      // Sweep is still coming up: no child to inspect on this tick.
      await sleep(pollIntervalMs);
    } else {
      onExecution?.(child.id);
      const review = await getExecution(fetch, child.id);
      lastReviewStatus = review.status;

      if (await isReviewAtApprovalGate({ fetch, review })) {
        const proposal = readProposalOrThrow(review);
        log.info(
          `Review execution ${review.id} is parked on its approval gate ` +
            `(status: ${review.status}, change_type: ${proposal.change_type})`
        );
        return { workflowExecutionId, reviewExecutionId: review.id, proposal };
      }

      // The child finished without ever pausing: the gate is guarded on the diagnose step
      // producing a summary, so there is no pending decision to answer. Fail with the state
      // that distinguishes the two causes instead of polling a review that will never park.
      if (isTerminal(review.status)) {
        throw new Error(
          `Review execution ${review.id} reached ${review.status} without pausing at the ` +
            `approval gate (pendingApproval=false) — ${classifyMissingProposal(review).reason}`
        );
      }

      await sleep(pollIntervalMs);
    }
  }

  throw new Error(
    `Review execution never paused at the approval gate within ${maxWaitMs}ms ` +
      `(last review status: ${lastReviewStatus ?? 'no review child discovered'}, ` +
      `worker status: ${lastWorkerStatus ?? 'unknown'}) — the spec needs ` +
      `pendingApproval=true to take either arm.`
  );
};

/**
 * Answer a parked review's gate with `approved` and wait for the review to settle.
 *
 * Approves/dismisses the review's pending proposal through the proposals routes —
 * the same bridge the analyst's UI buttons use (see `decideReviewProposal`). Returns
 * the terminal review execution so the caller can read the apply steps' outcomes
 * out of it.
 */
export const respondToReviewGate = async ({
  fetch,
  log,
  reviewExecutionId,
  approved,
  maxWaitMs = 5 * 60_000,
  pollIntervalMs = 3_000,
}: {
  fetch: HttpHandler;
  log: ToolingLog;
  reviewExecutionId: string;
  approved: boolean;
  maxWaitMs?: number;
  pollIntervalMs?: number;
}): Promise<WorkflowExecutionDto> => {
  const deadline = Date.now() + maxWaitMs;

  let answered = false;
  while (!answered && Date.now() < deadline) {
    const withSteps = await getExecution(fetch, reviewExecutionId);
    answered = await decideReviewProposal({
      fetch,
      log,
      stepExecutions: withSteps.stepExecutions ?? [],
      executionId: reviewExecutionId,
      approved,
      pollIntervalMs,
    });
  }
  if (!answered) {
    throw new Error(
      `Could not answer the approval gate of review execution ${reviewExecutionId} within ` +
        `${maxWaitMs}ms — its proposal never appeared as pending.`
    );
  }

  while (Date.now() < deadline) {
    const review = await getExecution(fetch, reviewExecutionId);
    if (isTerminal(review.status)) {
      return review;
    }
    await sleep(pollIntervalMs);
  }

  throw new Error(
    `Review execution ${reviewExecutionId} did not settle within ${maxWaitMs}ms after ` +
      `answering its gate (approved=${approved}).`
  );
};

/**
 * One line per step execution of a settled review, for failure messages: which steps ran,
 * and which of the apply/tag steps errored. A skipped step leaves no record, so an absent
 * `propose_query` here is itself the answer to "why was nothing applied?".
 */
export const describeStepExecutions = (execution: WorkflowExecutionDto): string =>
  (execution.stepExecutions ?? [])
    .map((step) => {
      const error = step.error ? ` error=${JSON.stringify(step.error).slice(0, 200)}` : '';
      return `${step.stepId}(${step.stepType})=${step.status}${error}`;
    })
    .join(', ');
