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
import { METRICS_ONBOARDING_AGENT_ID } from '../../../../agent_builder/agents/metrics_onboarding';
import { METRICS_ONBOARDING_TOOL_IDS } from '../../../../agent_builder/skills/metrics_onboarding';
import { chatTokenCountFromModelUsage } from '../../features/chat_token_count';
import type { MetricsProposal, RejectedProposal } from './proposals';
import { createRunBudget, type MetricsOnboardingBudgetLimits } from './run_budget';

export interface MetricsOnboardingTraceStep {
  order: number;
  tool: string;
  input: unknown;
  duration_ms: number | null;
  ok: boolean;
  error?: string;
}

export interface MetricsOnboardingRunResult {
  proposals: MetricsProposal[];
  rejected: RejectedProposal[];
  submitted: boolean;
  final_message: string | null;
  trace: MetricsOnboardingTraceStep[];
  tokens: ChatCompletionTokenCount;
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
}: {
  agentBuilder: AgentBuilderPluginStart;
  request: KibanaRequest;
  connectorId: string;
  source: { id: string; title: string };
  limits: MetricsOnboardingBudgetLimits;
  logSourceIds?: readonly string[];
  signal?: AbortSignal;
}): Promise<MetricsOnboardingRunResult> => {
  const startedAt = Date.now();
  const budget = createRunBudget(request, limits, source.id, logSourceIds);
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
      agentId: METRICS_ONBOARDING_AGENT_ID,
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
  const trace: MetricsOnboardingTraceStep[] = events.flatMap(({ event, at }) => {
    if (!isToolCallEvent(event)) {
      return [];
    }
    const result = results.get(event.data.tool_call_id);
    const error = result?.data.results.find(({ type }) => type === 'error')?.data as
      | { message?: string }
      | undefined;
    return [
      {
        order: 0,
        tool: event.data.tool_id,
        input: event.data.params,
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

  const lastSubmit = [...results.values()]
    .filter(({ data }) => sameTool(data.tool_id, METRICS_ONBOARDING_TOOL_IDS.submitProposals))
    .map(({ data }) => data.results.find(({ type }) => type !== 'error')?.data)
    .filter(isSubmitResultData)
    .pop();
  const round = events.map(({ event }) => event).find(isRoundCompleteEvent)?.data.round;

  return {
    proposals: lastSubmit?.proposals ?? [],
    rejected: lastSubmit?.rejected ?? [],
    submitted: Boolean(lastSubmit),
    final_message: round?.response?.message ?? null,
    trace,
    tokens: chatTokenCountFromModelUsage(round?.model_usage) ?? { ...EMPTY_TOKENS },
    budget: budget.snapshot(),
    duration_ms: Date.now() - startedAt,
  };
};
