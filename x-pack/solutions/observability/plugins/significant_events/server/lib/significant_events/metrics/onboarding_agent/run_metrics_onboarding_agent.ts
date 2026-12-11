/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { firstValueFrom, map, tap, toArray } from 'rxjs';
import type { KibanaRequest } from '@kbn/core/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { ChatCompletionTokenCount } from '@kbn/inference-common';
import {
  AgentExecutionMode,
  isRoundCompleteEvent,
  isToolCallEvent,
  isToolResultEvent,
} from '@kbn/agent-builder-common';
import { EMPTY_TOKENS } from '@kbn/nightshift-ai';
import {
  METRICS_ONBOARDING_AGENT_ID,
  METRICS_ONBOARDING_GENERIC_AGENT_ID,
} from '../../../../agent_builder/agents/metrics_onboarding';
import { METRICS_ONBOARDING_TOOL_IDS } from '../../../../agent_builder/skills/metrics_onboarding';
import { chatTokenCountFromModelUsage } from '../../features/chat_token_count';
import type { MetricsProposal, RejectedProposal } from './proposals';
import {
  createRunBudget,
  type MetricsOnboardingBudget,
  type MetricsOnboardingBudgetLimits,
} from './run_budget';
import type { getSourceOverview } from './source_overview';

export interface MetricsOnboardingTraceStep {
  order: number;
  tool: string;
  input: unknown;
  /** The model turn that asked for the call; calls asked for together share a turn. */
  turn: number;
  duration_ms: number | null;
  /** Characters of the tool result sent back to the model. */
  output_chars: number;
  ok: boolean;
  error?: string;
}

export interface MetricsOnboardingTokenComposition {
  llm_calls: number;
  input_tokens: number;
  cached_input_tokens: number;
  uncached_input_tokens: number;
  output_tokens: number;
  /** Input of the last model call: the full context at the end of the run. */
  last_call_input_tokens: number | null;
  tool_output_chars: number;
  /** Tool output at about 4 characters per token. An estimate, not a count. */
  tool_output_tokens_estimate: number;
  /**
   * First-turn input (instructions, skills, tool schemas, task), derived as the last call's input
   * minus what the run added: tool output (estimated) and model output. An estimate.
   */
  first_turn_input_tokens_estimate: number | null;
  per_turn: Array<{ turn: number; tools: string[]; output_chars: number }>;
}

export interface MetricsOnboardingRunResult {
  /** The last propose_definitions result: agent-made definitions that passed every check. */
  agent_definitions: NonNullable<MetricsOnboardingBudget['agentDefinitions']>;
  proposals: MetricsProposal[];
  rejected: RejectedProposal[];
  submitted: boolean;
  final_message: string | null;
  trace: MetricsOnboardingTraceStep[];
  tokens: ChatCompletionTokenCount;
  token_composition: MetricsOnboardingTokenComposition;
  /** Every submission: accepted proposals and rejections with their reasons. */
  submissions: MetricsOnboardingBudget['submissions'];
  /** What source_overview returned to the model, so a run shows what the agent saw. */
  source_overview?: Awaited<ReturnType<typeof getSourceOverview>>;
  budget: ReturnType<ReturnType<typeof createRunBudget>['snapshot']>;
  duration_ms: number;
}

interface SubmitResultData {
  proposals: MetricsProposal[];
  rejected: RejectedProposal[];
}

const isSubmitResultData = (data: unknown): data is SubmitResultData =>
  typeof data === 'object' &&
  data !== null &&
  Array.isArray((data as SubmitResultData).proposals) &&
  Array.isArray((data as SubmitResultData).rejected);

// Inline skill tools reach the model with dots replaced; compare both spellings.
const sameTool = (left: string, right: string) =>
  left.replaceAll('.', '_') === right.replaceAll('.', '_');

/** Runs the metrics onboarding agent once, dry, and returns proposals, a tool trace and token use. */
export const runMetricsOnboardingAgent = async ({
  agentBuilder,
  request,
  connectorId,
  source,
  limits,
  logSourceIds = [],
  signal,
  asOf,
  mode = 'both',
}: {
  agentBuilder: AgentBuilderPluginStart;
  request: KibanaRequest;
  connectorId: string;
  source: { id: string; title: string };
  limits: MetricsOnboardingBudgetLimits;
  logSourceIds?: readonly string[];
  signal?: AbortSignal;
  /** Pins every onboarding read to the past as of this time (F6). */
  asOf?: string;
  /** Which arm runs (F9). */
  mode?: MetricsOnboardingBudget['mode'];
}): Promise<MetricsOnboardingRunResult> => {
  const startedAt = Date.now();
  const budget = createRunBudget(request, limits, source.id, logSourceIds);
  budget.asOf = asOf;
  budget.mode = mode;
  // A model that ignores budget errors gets cut off well after the soft limit.
  const hardStop = new AbortController();
  const abortSignal = signal ? AbortSignal.any([signal, hardStop.signal]) : hardStop.signal;
  let toolCalls = 0;

  const { events$ } = await agentBuilder.execution.executeAgent({
    mode: AgentExecutionMode.standalone,
    request,
    abortSignal,
    useTaskManager: false,
    params: {
      agentId:
        mode === 'generic_tools'
          ? METRICS_ONBOARDING_GENERIC_AGENT_ID
          : METRICS_ONBOARDING_AGENT_ID,
      connectorId,
      nextInput: {
        message: JSON.stringify({
          task: 'Propose what is worth watching in this metrics source.',
          source_id: source.id,
          source_title: source.title,
          budget: {
            tool_calls: limits.maxToolCalls,
            query_seconds: Math.round(limits.maxQueryMs / 1000),
            proposals: limits.maxProposals,
          },
        }),
      },
    },
  });

  const events = await firstValueFrom(
    events$.pipe(
      map((event) => ({ event, at: Date.now() })),
      tap(({ event }) => {
        if (isToolCallEvent(event) && ++toolCalls > limits.maxToolCalls * 2) {
          hardStop.abort(new Error('Tool call hard limit reached'));
        }
      }),
      toArray()
    )
  );

  const results = new Map(
    events.flatMap(({ event, at }) =>
      isToolResultEvent(event) ? [[event.data.tool_call_id, { data: event.data, at }] as const] : []
    )
  );
  // A tool call after a tool result starts a new model turn.
  let turn = 0;
  let lastWasCall = false;
  const trace: MetricsOnboardingTraceStep[] = events.flatMap(({ event, at }) => {
    if (isToolResultEvent(event)) {
      lastWasCall = false;
    }
    if (!isToolCallEvent(event)) {
      return [];
    }
    if (!lastWasCall) {
      turn++;
    }
    lastWasCall = true;
    const result = results.get(event.data.tool_call_id);
    const error = result?.data.results.find(({ type }) => type === 'error')?.data as
      | { message?: string }
      | undefined;
    return [
      {
        order: 0,
        tool: event.data.tool_id,
        input: event.data.params,
        turn,
        output_chars: result ? JSON.stringify(result.data.results).length : 0,
        duration_ms:
          budget.toolDurations.get(event.data.tool_call_id) ?? (result ? result.at - at : null),
        ok: Boolean(result) && !error,
        ...(error?.message ? { error: error.message } : {}),
      },
    ];
  });
  trace.forEach((step, index) => {
    step.order = index + 1;
  });

  const lastSubmit =
    budget.submission ??
    [...results.values()]
      .filter(({ data }) => sameTool(data.tool_id, METRICS_ONBOARDING_TOOL_IDS.submitProposals))
      .map(({ data }) => data.results.find(({ type }) => type !== 'error')?.data)
      .filter(isSubmitResultData)
      .pop();
  const round = events.map(({ event }) => event).find(isRoundCompleteEvent)?.data.round;
  const usage = round?.model_usage;
  const toolOutputChars = trace.reduce((sum, step) => sum + step.output_chars, 0);
  const toolOutputTokens = Math.round(toolOutputChars / 4);
  const lastCallInput = usage?.last_call_input_tokens ?? null;
  const tokenComposition: MetricsOnboardingTokenComposition = {
    llm_calls: usage?.llm_calls ?? 0,
    input_tokens: usage?.input_tokens ?? 0,
    cached_input_tokens: usage?.cached_input_tokens ?? 0,
    uncached_input_tokens: (usage?.input_tokens ?? 0) - (usage?.cached_input_tokens ?? 0),
    output_tokens: usage?.output_tokens ?? 0,
    last_call_input_tokens: lastCallInput,
    tool_output_chars: toolOutputChars,
    tool_output_tokens_estimate: toolOutputTokens,
    first_turn_input_tokens_estimate:
      lastCallInput === null
        ? null
        : Math.max(0, lastCallInput - toolOutputTokens - (usage?.output_tokens ?? 0)),
    per_turn: [...new Set(trace.map((step) => step.turn))].map((turnNumber) => {
      const steps = trace.filter((step) => step.turn === turnNumber);
      return {
        turn: turnNumber,
        tools: steps.map(({ tool }) => tool.replace('platform_sig_events_metrics_', '')),
        output_chars: steps.reduce((sum, step) => sum + step.output_chars, 0),
      };
    }),
  };

  return {
    proposals: lastSubmit?.proposals ?? [],
    rejected: lastSubmit?.rejected ?? [],
    submitted: Boolean(lastSubmit),
    final_message: round?.response?.message ?? null,
    trace,
    tokens: chatTokenCountFromModelUsage(usage) ?? { ...EMPTY_TOKENS },
    token_composition: tokenComposition,
    submissions: budget.submissions,
    agent_definitions: budget.agentDefinitions ?? { accepted: [], rejected: [] },
    source_overview: [...results.values()]
      .filter(({ data }) => sameTool(data.tool_id, METRICS_ONBOARDING_TOOL_IDS.sourceOverview))
      .map(({ data }) => data.results.find(({ type }) => type !== 'error')?.data)
      .find((data): data is Awaited<ReturnType<typeof getSourceOverview>> => Boolean(data)),
    budget: budget.snapshot(),
    duration_ms: Date.now() - startedAt,
  };
};
