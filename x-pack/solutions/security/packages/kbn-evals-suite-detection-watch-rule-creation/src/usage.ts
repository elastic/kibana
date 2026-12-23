/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowStepExecutionDto } from '@kbn/workflows';
import { estimateCostUsd, getModelPrice, getTokenRates } from '@kbn/eis-model-pricing';
import { DRAFT_STEP_ID } from './constants';

export interface DraftUsage {
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  /** Reported by the direct drafting step only. */
  cacheWriteTokens?: number;
  modelCalls?: number;
}

export const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

export const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

const asCount = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

/** Output of the step record that has one. A step also writes a record with no output. */
export const stepOutput = (
  steps: WorkflowStepExecutionDto[],
  stepId: string
): Record<string, unknown> | undefined =>
  asRecord(steps.find((record) => record.stepId === stepId && record.output != null)?.output);

/** The model and tokens `draft_creation` reports in `metadata.usage`. */
export const extractUsage = (
  steps: WorkflowStepExecutionDto[]
): { connectorId?: string; usage?: DraftUsage } => {
  const usage = asRecord(asRecord(stepOutput(steps, DRAFT_STEP_ID)?.metadata)?.usage);
  if (!usage) {
    return {};
  }
  return {
    connectorId: asString(usage.connectorId),
    usage: {
      inputTokens: asCount(usage.inputTokens),
      outputTokens: asCount(usage.outputTokens),
      cachedTokens: asCount(usage.cachedTokens),
      cacheWriteTokens: asCount(usage.cacheWriteTokens),
      modelCalls: asCount(usage.llmCalls),
    },
  };
};

/** Sums the model calls of every round, as Agent Builder records them on the conversation. */
export const countRoundCalls = (source: unknown): number | undefined => {
  const rounds = asRecord(source)?.conversation_rounds;
  if (!Array.isArray(rounds)) {
    return undefined;
  }
  return rounds.reduce<number>(
    (sum, round) => sum + (asCount(asRecord(asRecord(round)?.model_usage)?.llm_calls) ?? 0),
    0
  );
};

/** EIS price key of a preconfigured endpoint: `.openai-gpt-6-sol-chat_completion` is `openai-gpt-6-sol`. */
export const toPriceModel = (inferenceId: string): string =>
  inferenceId.replace(/^\./, '').replace(/-chat_completion$/, '');

/** The draft's cost in USD at EIS list prices. A lower bound when the usage has no cache writes. */
export const estimateDraftCost = (
  connectorId: string | undefined,
  usage: DraftUsage | undefined
): number | undefined => {
  const price = connectorId ? getModelPrice(toPriceModel(connectorId)) : undefined;
  const { inputTokens, outputTokens, cachedTokens = 0, cacheWriteTokens = 0 } = usage ?? {};
  if (!price || inputTokens === undefined || outputTokens === undefined) {
    return undefined;
  }
  if (cachedTokens + cacheWriteTokens > inputTokens) {
    return undefined;
  }
  // The usage is a sum over calls, so the long prompt tier can't be told apart; it starts at 272k.
  return estimateCostUsd(
    { inputTokens, cachedTokens, cacheWriteTokens, outputTokens },
    getTokenRates(price, 0)
  );
};
