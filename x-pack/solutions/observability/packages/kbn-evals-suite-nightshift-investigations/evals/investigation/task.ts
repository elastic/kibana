/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NO_CONCLUSION_ERROR } from '@kbn/nightshift-investigation-evaluators';
import { setTimeout } from 'timers/promises';
import type { HttpHandler } from '@kbn/core/public';
import { ConversationRoundStatus } from '@kbn/agent-builder-common';
import type { ConversationRound } from '@kbn/agent-builder-common';
import type { EvalConnector } from '@kbn/evals';
import { MAX_TEXT_LENGTH } from '@kbn/significant-events-schema';
import type { StartInvestigationResponse } from '@kbn/nightshift-investigations-plugin/common';
import type { Investigation } from '@kbn/agentic-investigations-plugin/common';
import { extractAccessedDecisionTrees } from './decision_tree_evidence';
import { releaseEvalSandbox } from './release_sandbox';
import { extractFinalResponse, extractToolCallTrajectory } from './tool_call_trajectory';
import { countSandboxEgressDenials, countToolCalls, extractUsage } from './usage';
import type {
  InvestigationExample,
  InvestigationReport,
  InvestigationTaskOutput,
  TrajectoryStep,
} from './types';

/** Matches the investigation workflow's `investigate` step timeout. */
export const INVESTIGATION_TIMEOUT_MS = 30 * 60_000;
/** The execution error of a run that ended without a `verdict`; judges still grade its hypotheses. */
export { NO_CONCLUSION_ERROR };
/** Starts the execution error of an investigation that outlived its timeout. */
export const STILL_IN_PROGRESS_ERROR_PREFIX = 'Investigation was still in progress after ';
/** Starts the execution error of a round the agent failed. */
export const ROUND_FAILED_ERROR_PREFIX = 'Investigation round failed: ';
export const UNPERSISTED_CONVERSATION_ERROR =
  'Investigation conversation still had an unfinished round after polling';
/** A finished investigation whose conversation never showed a round: the harness's failure. */
export const MISSING_CONVERSATION_ERROR_PREFIX =
  'Investigation finished but its conversation had no rounds after ';
const MAX_PERSISTED_REPORT_BYTES = 512 * 1024;
const POLL_INTERVAL_MS = 1000;
/** How many polls a finished investigation's conversation gets to persist its rounds. */
const CONVERSATION_PERSIST_ATTEMPTS = 60;

/** The shared investigations API; the investigation id is its Agent Builder conversation id. */
const investigationPath = (id: string) =>
  `/internal/investigations/investigations/${encodeURIComponent(id)}`;
const INVESTIGATIONS_API_HEADERS = { 'elastic-api-version': '1' };

/** Keeps as many (already per-field-bounded) trajectory steps, in order, as fit the byte budget. */
const boundTrajectory = (trajectory: TrajectoryStep[]): TrajectoryStep[] => {
  const bounded: TrajectoryStep[] = [];
  let bytes = 0;
  for (const step of trajectory) {
    const size = Buffer.byteLength(JSON.stringify(step), 'utf8');
    if (bytes + size > MAX_PERSISTED_REPORT_BYTES) break;
    bounded.push(step);
    bytes += size;
  }
  return bounded;
};

const boundOutput = (output: InvestigationTaskOutput): InvestigationTaskOutput => {
  const { structured_report: report, execution_error: executionError } = output;
  if (report && Buffer.byteLength(JSON.stringify(report), 'utf8') > MAX_PERSISTED_REPORT_BYTES) {
    // Full evidence remains on the investigation and its agent traces, outside the score body.
    output.structured_report = {
      summary: report.summary?.slice(0, MAX_TEXT_LENGTH),
      conclusion: report.conclusion?.slice(0, MAX_TEXT_LENGTH),
      severity: report.severity,
    };
    output.report_truncated = true;
  }
  if (executionError && executionError.length > MAX_TEXT_LENGTH) {
    output.execution_error = `${executionError.slice(0, MAX_TEXT_LENGTH)} [truncated]`;
  }
  return output;
};

const httpStatus = (error: unknown): number | undefined => {
  const { status, response, body } = (error ?? {}) as {
    status?: number;
    response?: { status?: number };
    body?: { statusCode?: number };
  };
  return status ?? response?.status ?? body?.statusCode;
};

const isNotFound = (error: unknown): boolean => httpStatus(error) === 404;

/**
 * A shard that is still starting, or a brief upstream failure, comes back as 500–504. The
 * investigation keeps running, so a poll treats that like "not yet" and tries again.
 */
const TRANSIENT_READ_STATUSES = new Set([500, 502, 503, 504]);
/** A 500-504 read, which a poll retries instead of failing the run. */
export const isTransientReadError = (error: unknown): boolean => {
  const status = httpStatus(error);
  return status !== undefined && TRANSIENT_READ_STATUSES.has(status);
};

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Reads the investigation from the shared API. A start returns its id before the investigation's
 * run creates the conversation, so a 404 means "not yet" and reads as undefined.
 */
const readInvestigation = async (
  fetch: HttpHandler,
  id: string
): Promise<Investigation | undefined> => {
  try {
    return await fetch<Investigation>(investigationPath(id), {
      headers: INVESTIGATIONS_API_HEADERS,
    });
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
};

const readConversation = async (
  fetch: HttpHandler,
  id: string
): Promise<{ rounds: ConversationRound[] } | undefined> => {
  try {
    return await fetch<{ rounds: ConversationRound[] }>(
      `/api/agent_builder/conversations/${encodeURIComponent(id)}`,
      { headers: { 'elastic-api-version': '2023-10-31' } }
    );
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
};

/**
 * Why the last round stopped, when the agent failed or was aborted. Agent Builder keeps such a
 * round as `completed`, so without this a crash would read as an investigation that concluded nothing.
 */
const roundInterruptionError = (rounds: ConversationRound[]): string | undefined => {
  const interruption = rounds.at(-1)?.interruption;
  if (!interruption) return undefined;
  if (interruption.type === 'failed') {
    return `${ROUND_FAILED_ERROR_PREFIX}${interruption.error.message}`;
  }
  const source = interruption.aborted_by?.source;
  return `Investigation round was aborted${source ? ` by ${source}` : ''}`;
};

const isPersisted = (conversation: { rounds: ConversationRound[] } | undefined): boolean =>
  Boolean(
    conversation &&
    conversation.rounds.length > 0 &&
    conversation.rounds.every(({ status }) => status !== ConversationRoundStatus.inProgress)
  );

/**
 * Reads the investigation's conversation. A finished investigation can report done before Agent
 * Builder persists its last round, so it waits for every round to be persisted and finished.
 */
const readFinishedConversation = async (
  fetch: HttpHandler,
  id: string,
  waitForRounds: boolean
): Promise<{ rounds: ConversationRound[] }> => {
  let lastTransient: unknown;
  const read = async () => {
    try {
      const conversation = await readConversation(fetch, id);
      lastTransient = undefined;
      return conversation;
    } catch (error) {
      if (!isTransientReadError(error)) throw error;
      lastTransient = error;
      return undefined;
    }
  };
  let conversation = await read();
  for (
    let attempt = 1;
    waitForRounds && !isPersisted(conversation) && attempt < CONVERSATION_PERSIST_ATTEMPTS;
    attempt++
  ) {
    await setTimeout(POLL_INTERVAL_MS);
    conversation = await read();
  }
  if (!conversation || conversation.rounds.length === 0) {
    if (lastTransient && !conversation) throw lastTransient;
    throw new Error('Investigation conversation has no persisted rounds');
  }
  return conversation;
};

/** Reads the investigation again; a transient failure or a 404 keeps the snapshot already read. */
const rereadInvestigation = async (
  fetch: HttpHandler,
  current: Investigation
): Promise<Investigation> => {
  try {
    return (await readInvestigation(fetch, current.id)) ?? current;
  } catch (error) {
    if (isTransientReadError(error)) return current;
    throw error;
  }
};

/** What the investigation recorded, in the shape the judges read. */
export const toInvestigationReport = ({
  metadata,
  hypotheses,
  impact,
  proposals,
}: Investigation): InvestigationReport => ({
  summary: metadata.summary,
  conclusion: metadata.verdict,
  severity: metadata.severity,
  hypotheses: hypotheses?.hypotheses,
  impact,
  proposals: proposals.map(({ title, comment, status }) => ({ title, comment, status })),
});

/**
 * Waits up to `timeoutMs` for an investigation, its last round included, to end, and says whether
 * it did. One not found yet may still be created by its workflow, so it does not count as ended.
 */
export const waitForInvestigationToEnd = async (
  fetch: HttpHandler,
  id: string,
  timeoutMs: number
): Promise<boolean> => {
  const started = Date.now();
  for (;;) {
    const investigation = await readInvestigation(fetch, id);
    if (
      investigation &&
      !investigation.in_progress &&
      isPersisted(await readConversation(fetch, id))
    ) {
      return true;
    }
    if (Date.now() - started >= timeoutMs) return false;
    await setTimeout(POLL_INTERVAL_MS);
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Runs a manual investigation and retains a bounded report with references to its full evidence. */
export const runInvestigation = async (
  fetch: HttpHandler,
  example: InvestigationExample,
  connector: Pick<EvalConnector, 'id'>,
  {
    timeoutMs = INVESTIGATION_TIMEOUT_MS,
    releaseSandbox = true,
  }: { timeoutMs?: number; releaseSandbox?: boolean } = {}
): Promise<InvestigationTaskOutput> => {
  const started = Date.now();
  const output: InvestigationTaskOutput = {
    case_id: example.metadata.case_id,
    query: example.input.question,
  };
  let investigation: Investigation | undefined;
  let conversation: { rounds: ConversationRound[] } | undefined;
  try {
    const { investigation_id: investigationId } = await fetch<StartInvestigationResponse>(
      '/internal/nightshift/investigations',
      {
        method: 'POST',
        body: JSON.stringify({
          subject: { type: 'manual' },
          message: example.input.question,
          // An example may carry what does not fit in the message, such as an earlier round.
          ...(isRecord(example.input.context) ? { context: example.input.context } : {}),
          connector_id: connector.id,
        }),
      }
    );
    output.investigation_id = investigationId;
    output.conversation_id = investigationId;
    let lastTransient: unknown;
    const readSnapshot = async () => {
      try {
        const snapshot = await readInvestigation(fetch, investigationId);
        lastTransient = undefined;
        return snapshot;
      } catch (error) {
        if (!isTransientReadError(error)) throw error;
        lastTransient = error;
        return undefined;
      }
    };
    const readRound = async (id: string) => {
      try {
        const snapshot = await readConversation(fetch, id);
        lastTransient = undefined;
        return snapshot;
      } catch (error) {
        if (!isTransientReadError(error)) throw error;
        lastTransient = error;
        return undefined;
      }
    };
    investigation = await readSnapshot();
    // `in_progress` can end before the agent's round is persisted, so the run is only over once that
    // round has finished too. A transient conversation read is retried on its
    // own; an unfinished round goes back to the investigation, whose verdict may have landed.
    while (!investigation || investigation.in_progress || !isPersisted(conversation)) {
      output.workflow_status = 'running';
      if (Date.now() - started > timeoutMs) {
        const minutes = timeoutMs / 60_000;
        // Only a run the agent was still working on timed out; a finished one whose conversation
        // never persisted is a harness failure, which ORCA leaves unscored rather than scoring 0.
        const agentStillWorking =
          investigation?.in_progress || Boolean(conversation?.rounds.length);
        const waited = !investigation
          ? `Investigation was not created within ${minutes} minutes`
          : agentStillWorking
            ? `${STILL_IN_PROGRESS_ERROR_PREFIX}${minutes} minutes`
            : `${MISSING_CONVERSATION_ERROR_PREFIX}${minutes} minutes`;
        throw new Error(
          lastTransient ? `${waited}. Last read failed: ${errorMessage(lastTransient)}` : waited
        );
      }
      await setTimeout(POLL_INTERVAL_MS);
      if (!investigation || investigation.in_progress) {
        investigation = (await readSnapshot()) ?? investigation;
        continue;
      }
      conversation = await readRound(investigation.id);
      if (!conversation && lastTransient) {
        continue;
      }
      if (!isPersisted(conversation)) {
        investigation = (await readSnapshot()) ?? investigation;
      }
    }
    output.time_to_report_ms = Date.now() - started;
    // The verdict may have been written after the last read, while the round was finishing. A
    // transient failure here keeps the snapshot already read.
    investigation = (await readSnapshot()) ?? investigation;
  } catch (error) {
    output.execution_error = errorMessage(error);
  }
  if (!investigation || !output.investigation_id) {
    if (releaseSandbox) {
      await releaseEvalSandbox(fetch, output.conversation_id);
    }
    return boundOutput(output);
  }

  // A timeout or failed poll must not discard the conversation accumulated before the failure.
  try {
    output.workflow_status = investigation.in_progress ? 'running' : 'complete';
    output.structured_report = toInvestigationReport(investigation);
    if (!isPersisted(conversation)) {
      conversation = await readFinishedConversation(
        fetch,
        investigation.id,
        !investigation.in_progress
      );
    }
    if (!conversation) throw new Error('Investigation conversation has no persisted rounds');
    // The timeout's missing-conversation error stood only until a round could be read: the rounds
    // now say whether the agent failed, ended without a conclusion, or finished. The snapshot that
    // error came from predates the deadline, so recovery re-reads it. Nightshift investigations stay
    // in progress while their workflow runs (#308851), and with findings_recorder off the conclusion
    // comes from the round's final reply that recovery already read. The useful catch is when
    // InProgressResolver swallows a failed workflow lookup and reports finished while the run is
    // still going: seeing in_progress again keeps the run a timeout past its deadline.
    if (output.execution_error?.startsWith(MISSING_CONVERSATION_ERROR_PREFIX)) {
      investigation = await rereadInvestigation(fetch, investigation);
      output.structured_report = toInvestigationReport(investigation);
      if (investigation.in_progress) {
        output.workflow_status = 'running';
        output.execution_error = `${STILL_IN_PROGRESS_ERROR_PREFIX}${timeoutMs / 60_000} minutes`;
      } else {
        delete output.execution_error;
      }
    }
    if (!investigation.in_progress && !isPersisted(conversation)) {
      output.execution_error = UNPERSISTED_CONVERSATION_ERROR;
    }
    const reply = extractFinalResponse(conversation.rounds);
    if (reply && !output.structured_report.conclusion) {
      // The agent answers in its final message instead of recording a verdict on the investigation.
      output.structured_report = {
        ...output.structured_report,
        summary: output.structured_report.summary ?? reply,
        conclusion: reply,
      };
    }
    if (!investigation.in_progress) {
      // The investigation has no failed state, so its last round says whether the agent crashed,
      // even after recording a verdict, or simply recorded no conclusion.
      const interruption = roundInterruptionError(conversation.rounds);
      if (interruption) {
        output.execution_error ??= interruption;
      } else if (!output.structured_report.conclusion) {
        output.execution_error ??= NO_CONCLUSION_ERROR;
      }
    }
    output.conversation_round_count = conversation.rounds.length;
    output.usage = extractUsage(conversation.rounds);
    output.tool_call_count = countToolCalls(conversation.rounds);
    output.sandbox_egress_denied_count = countSandboxEgressDenials(conversation.rounds);
    const roundTraceIds = conversation.rounds.map(({ trace_id: traceId }) =>
      (typeof traceId === 'string' ? [traceId] : (traceId ?? [])).filter(Boolean)
    );
    output.traceIds = roundTraceIds.flat();
    output.traceId = output.traceIds.at(-1);
    output.missingTraceRounds = roundTraceIds.filter((ids) => ids.length === 0).length;
    // A run still in progress (a timeout), or a conversation whose last round is not saved yet,
    // may be missing calls from `traceIds`.
    output.tracesIncomplete = output.workflow_status === 'running' || !isPersisted(conversation);
    const accessedTrees = extractAccessedDecisionTrees(conversation.rounds);
    if (accessedTrees.length > 0) {
      output.decision_trees_accessed = accessedTrees.map(({ tree_id: treeId, content }) => ({
        tree_id: treeId,
        content: content.slice(0, MAX_TEXT_LENGTH),
      }));
    }
    const trajectory = extractToolCallTrajectory(conversation.rounds).map((step) => ({
      ...step,
      result: step.result.slice(0, MAX_TEXT_LENGTH),
    }));
    if (trajectory.length > 0) {
      output.tool_call_trajectory = boundTrajectory(trajectory);
    }
  } catch (error) {
    output.execution_error ??= error instanceof Error ? error.message : String(error);
  }
  if (releaseSandbox) {
    await releaseEvalSandbox(fetch, output.conversation_id);
  }
  return boundOutput(output);
};
