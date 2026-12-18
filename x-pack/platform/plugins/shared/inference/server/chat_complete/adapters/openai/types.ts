/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type OpenAI from 'openai';
import type { ChatCompletionReasoning } from '@kbn/inference-common';

export type OpenAIRequest = Omit<
  OpenAI.ChatCompletionCreateParams,
  'model' | 'reasoning_effort'
> & {
  model?: string;
  /** Widened with `none`, which the `openai` SDK types omit. */
  reasoning_effort?: OpenAI.ChatCompletionCreateParams['reasoning_effort'] | 'none';
  /**
   * Output cap for OpenAI reasoning models, which reject `max_tokens`.
   * Declared here so the field is kept when the installed OpenAI SDK types omit it.
   */
  max_completion_tokens?: number;
  /**
   * Elasticsearch unified chat completion reasoning config (not OpenAI's `reasoning_effort`).
   * Forwarded to `_inference/chat_completion` for provider translation.
   */
  reasoning?: ChatCompletionReasoning;
};

/** Chunk delta with `reasoning`, which the `openai` SDK types omit. */
export type OpenAIChatCompletionChunkDelta =
  OpenAI.ChatCompletionChunk['choices'][number]['delta'] & {
    reasoning?: string | null;
  };

/** Completion message with `reasoning`, which the `openai` SDK types omit. */
export type OpenAIChatCompletionMessage = OpenAI.ChatCompletionMessage & {
  reasoning?: string | null;
};

/** Usage with the Elasticsearch inference API's `cache_write_tokens`, which the `openai` SDK types omit. */
export type OpenAICompletionUsage = OpenAI.CompletionUsage & {
  prompt_tokens_details?: OpenAI.CompletionUsage.PromptTokensDetails & {
    cache_write_tokens?: number;
  };
};

// duplicated from x-pack/platform/plugins/shared/stack_connectors/common/openai/constants.ts
// because depending on stack_connectors from the inference plugin creates a cyclic dependency...
export enum OpenAiProviderType {
  OpenAi = 'OpenAI',
  AzureAi = 'Azure OpenAI',
  Other = 'Other',
}
