/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InferenceConnector } from '@kbn/inference-common';
import { normalizeMaxTokens } from '@kbn/inference-common';

/**
 * OpenAI reasoning models reject `max_tokens` and require `max_completion_tokens`.
 * The same families skip temperature in `get_temperature.ts`, plus o4, which has the same limit.
 */
const OPENAI_MODELS_REQUIRING_MAX_COMPLETION_TOKENS = ['o1', 'o3', 'o4', 'gpt-5'];

interface OutputTokenLimitOptions {
  connector?: InferenceConnector;
  modelName?: string;
  modelId?: string;
  /**
   * The `inference` and `inference_endpoint` adapters call Elasticsearch's unified
   * `_inference/chat_completion` API, which only declares `max_completion_tokens` and rejects an
   * unknown `max_tokens` field with a 400. Elasticsearch then maps it to whatever the underlying
   * provider expects, so these adapters must always send `max_completion_tokens` regardless of
   * model name. Only the OpenAI connector adapter, which calls the provider directly, needs the
   * model-name check below.
   */
  alwaysMaxCompletionTokens?: boolean;
  /**
   * Connector-level ceiling for callers that have no `InferenceConnector` at hand, such as the
   * inference endpoint path. Takes precedence over `connector.config.maxTokens`.
   */
  connectorMaxTokens?: unknown;
}

export type OutputTokenLimit =
  | { max_tokens: number }
  | { max_completion_tokens: number }
  | Record<string, never>;

// Matches a reasoning family only as a whole token: at the start of the base model name or after a
// separator (`.openai-gpt-5.4-chat`, `gpt-5.2-chat`, `o4-mini`), never inside another word (`foo1`).
const MAX_COMPLETION_TOKENS_FAMILY = new RegExp(
  `(?:^|[^a-z0-9])(?:${OPENAI_MODELS_REQUIRING_MAX_COMPLETION_TOKENS.join('|')})(?![a-z0-9])`
);

const modelRequiresMaxCompletionTokens = (model: string): boolean => {
  const normalizedModelName = model.toLowerCase();
  // Provider prefixes like `openai/gpt-5` or `llm-gateway/gpt-5.2-chat`: use the base model name.
  const baseModelName = normalizedModelName.split('/').pop() ?? normalizedModelName;
  return MAX_COMPLETION_TOKENS_FAMILY.test(baseModelName);
};

/**
 * Azure OpenAI connectors have no model setting: the model is the deployment name in the URL path
 * (`.../openai/deployments/gpt-5-chat/chat/completions`).
 */
const getAzureDeploymentName = (apiUrl: unknown): string | undefined => {
  if (typeof apiUrl !== 'string') {
    return undefined;
  }
  const match = /\/deployments\/([^/?#]+)/i.exec(apiUrl);
  return match ? decodeURIComponent(match[1]) : undefined;
};

/**
 * Maps a caller token cap onto the OpenAI-shaped field the target model accepts.
 * Invalid caps are omitted so the provider default applies.
 */
export const getOutputTokenLimit = (
  maxTokens: unknown,
  {
    connector,
    modelName,
    modelId,
    alwaysMaxCompletionTokens,
    connectorMaxTokens,
  }: OutputTokenLimitOptions = {}
): OutputTokenLimit => {
  // `config.maxTokens` is a hard ceiling set on the connector: it applies when the caller sends no
  // cap and lowers any larger caller cap, but never raises a smaller one.
  const callerCap = normalizeMaxTokens(maxTokens);
  const connectorCap = normalizeMaxTokens(connectorMaxTokens ?? connector?.config?.maxTokens);
  const normalized =
    callerCap !== undefined && connectorCap !== undefined
      ? Math.min(callerCap, connectorCap)
      : (callerCap ?? connectorCap);
  if (normalized === undefined) {
    return {};
  }

  if (alwaysMaxCompletionTokens) {
    return { max_completion_tokens: normalized };
  }

  const model =
    modelName?.trim() ||
    modelId?.trim() ||
    connector?.config?.providerConfig?.model_id ||
    connector?.config?.defaultModel ||
    getAzureDeploymentName(connector?.config?.apiUrl);

  if (typeof model === 'string' && modelRequiresMaxCompletionTokens(model)) {
    return { max_completion_tokens: normalized };
  }

  return { max_tokens: normalized };
};
