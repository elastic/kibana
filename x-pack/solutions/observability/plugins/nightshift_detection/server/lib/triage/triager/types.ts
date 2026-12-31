/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BaselineComparisonResult } from '../../../../common/baseline_comparison';
import type { GroundingFailure, TriagerToolUsage } from '../../../../common/triager_replay';
import type { TriagerCase } from '../../triager_case/triager_case_types';

/**
 * The Agent Builder run contract the runner relies on, read from
 * `agent-builder-server/execution/types.ts` and `agent-builder-common/chat`:
 * - Start: `agentBuilder.execution.executeAgent({ mode: AgentExecutionMode.standalone, request,
 *   abortSignal, params })` with `params` = `{ agentId, connectorId?, structuredOutput: true,
 *   outputSchema: getTriagerBatchOutputSchema(), nextInput: { message, attachments: [{ type:
 *   NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE, data: <DetectionBatchData> }] } }`.
 * - Result: `{ executionId, events$ }`. The `round_complete` event holds `data.round`:
 *   `response.structured_output` is the answers object; `steps[]` hold the tool calls with
 *   `tool_id`, `params` and `results`; `model_usage` holds `llm_calls`, `input_tokens`,
 *   `output_tokens`, `cached_input_tokens?` and `model?`; `interruption` is set when the run failed
 *   or was aborted.
 * - A grounding tool call names its case in `params.scope.detection_id`; an evidence scope may omit
 *   it in a batch of one case (`grounding/scope/scope_schema.ts`).
 * - A failure is an error of `events$` or a round whose `interruption` is set, and a start can be
 *   refused before `events$` exists; `createTriagerAgentRunner` turns each into `error` or `timeout`.
 * - The run executes as the request it is given, and the attachment's `resolve` needs that request
 *   to be the space's detection service account, as `AccountScope` binds it.
 */

/** What the planner needs to know about one signal to triage; the caller builds it from the signal. */
export interface TriageCandidate {
  /** The case's `detection_id`; unique within a run. */
  caseId: string;
  /**
   * The series the signal belongs to; only the latest breached signal of a series is triaged. A
   * series is identified by `strategyId` and `groupHash` together.
   */
  groupHash: string;
  /** The strategy that wrote the signal, for its daily cap on new events. */
  strategyId: string;
  /** The fairness queue: the signal's `source_id`, or its strategy id when it has none. */
  queue: string;
  /** When the signal breached, in epoch milliseconds; oldest first, ties broken by `caseId`. */
  at: number;
}

/** A batch of up to `TRIAGER_BATCH_MAX` candidates, oldest first. */
export type TriageBatch = TriageCandidate[];

/** The planned case shared by the agent, fallback and answer validator. */
export interface TriageCase {
  candidate: TriageCandidate;
  triagerCase: TriagerCase;
  /** How the signal compares with normal; the template shows it, and omits it when absent. */
  baseline?: BaselineComparisonResult;
}

/** One grounding tool call of a run, reduced to what the validator needs. */
export interface ToolStepSummary {
  toolId: string;
  /** The case the call was scoped to, from `params.scope.detection_id`; absent when it named none. */
  caseId?: string;
  /** Every ref the call returned, such as `E1-pattern#2` or `logs-1a2b3c#2`. */
  refs: readonly string[];
}

/** Tokens a run used, from the round's `model_usage`. */
export interface TriagerUsage {
  model?: string;
  promptTokens: number;
  cachedTokens: number;
  completionTokens: number;
  modelCalls?: number;
  lastCallInputTokens?: number;
}

export interface InstructionsVersion {
  /** Hash of the instructions the agent profile ran with. */
  effective: string;
  /** Hash of the instructions shipped with the plugin. */
  shipped: string;
}

export type { GroundingFailure } from '../../../../common/triager_replay';

/** What one agent run returned, with the failure kinds the runner turns into reasons. */
export type AgentRunOutput = (
  | { status: 'completed'; answers: unknown; toolSteps: ToolStepSummary[] }
  | { status: 'timeout' }
  | { status: 'error'; message: string; groundingFailure?: GroundingFailure }
) & { instructionsVersion?: InstructionsVersion; usage?: TriagerUsage; tools?: TriagerToolUsage };

/** Runs the triager agent on a batch; the one place that calls Agent Builder. */
export interface TriagerAgentRunner {
  run(params: { cases: TriageCase[]; timeoutMs?: number }): Promise<AgentRunOutput>;
}
