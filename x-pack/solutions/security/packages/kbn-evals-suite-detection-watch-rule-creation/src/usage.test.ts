/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowStepExecutionDto } from '@kbn/workflows';
import { DRAFT_STEP_ID } from './constants';
import { countRoundCalls, estimateDraftCost, extractUsage, toPriceModel } from './usage';

const SOL = '.openai-gpt-6-sol-chat_completion';

const draftWith = (output: unknown) =>
  [
    { stepId: DRAFT_STEP_ID, output: null },
    { stepId: DRAFT_STEP_ID, output },
  ] as unknown as WorkflowStepExecutionDto[];

describe('extractUsage', () => {
  it('reads the model and tokens from metadata.usage', () => {
    expect(
      extractUsage(
        draftWith({
          metadata: {
            usage: { connectorId: SOL, inputTokens: 1000, outputTokens: 200, cachedTokens: 400 },
          },
        })
      )
    ).toEqual({
      connectorId: SOL,
      usage: {
        inputTokens: 1000,
        outputTokens: 200,
        cachedTokens: 400,
        cacheWriteTokens: undefined,
        modelCalls: undefined,
      },
    });
  });

  it('reads the cache writes and calls the direct drafting step reports', () => {
    expect(
      extractUsage(
        draftWith({
          metadata: {
            usage: {
              inputTokens: 10,
              outputTokens: 2,
              cachedTokens: 4,
              cacheWriteTokens: 5,
              llmCalls: 3,
            },
          },
        })
      ).usage
    ).toEqual({
      inputTokens: 10,
      outputTokens: 2,
      cachedTokens: 4,
      cacheWriteTokens: 5,
      modelCalls: 3,
    });
  });

  it('returns nothing when the step reported no usage', () => {
    expect(extractUsage(draftWith({ structured_output: {} }))).toEqual({});
  });

  it('drops counts that are not whole non-negative numbers', () => {
    expect(
      extractUsage(draftWith({ metadata: { usage: { inputTokens: -1, outputTokens: '5' } } })).usage
    ).toEqual({
      inputTokens: undefined,
      outputTokens: undefined,
      cachedTokens: undefined,
      cacheWriteTokens: undefined,
      modelCalls: undefined,
    });
  });
});

describe('countRoundCalls', () => {
  it('sums llm_calls over the rounds', () => {
    expect(
      countRoundCalls({
        conversation_rounds: [
          { model_usage: { llm_calls: 9 } },
          { model_usage: { llm_calls: 3 } },
          {},
        ],
      })
    ).toBe(12);
  });

  it('returns undefined without rounds', () => {
    expect(countRoundCalls({})).toBeUndefined();
  });
});

describe('estimateDraftCost', () => {
  it('maps a preconfigured endpoint id to its price key', () => {
    expect(toPriceModel(SOL)).toBe('openai-gpt-6-sol');
  });

  it('prices uncached, cached and output tokens at the Sol list price', () => {
    // $3 input, $0.30 cached, $14 output per 1M tokens.
    expect(
      estimateDraftCost(SOL, {
        inputTokens: 1_000_000,
        cachedTokens: 400_000,
        outputTokens: 10_000,
      })
    ).toBeCloseTo(0.6 * 3 + 0.4 * 0.3 + 0.01 * 14);
  });

  it('prices cache writes at the cache write rate when the step reports them', () => {
    // $3.75 per 1M cache write tokens.
    expect(
      estimateDraftCost(SOL, {
        inputTokens: 1_000_000,
        cachedTokens: 400_000,
        cacheWriteTokens: 500_000,
        outputTokens: 0,
      })
    ).toBeCloseTo(0.1 * 3 + 0.4 * 0.3 + 0.5 * 3.75);
  });

  it('returns undefined for a model with no price or for missing usage', () => {
    expect(estimateDraftCost('.unknown-model', { inputTokens: 1, outputTokens: 1 })).toBe(
      undefined
    );
    expect(estimateDraftCost(SOL, undefined)).toBeUndefined();
  });

  it('returns undefined when cache reads exceed input', () => {
    expect(
      estimateDraftCost(SOL, { inputTokens: 10, cachedTokens: 20, outputTokens: 1 })
    ).toBeUndefined();
  });
});
