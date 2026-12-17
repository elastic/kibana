/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InferenceTaskType as EsInferenceTaskType } from '@elastic/elasticsearch/lib/api/types';

export const COMPLETION_TASK_TYPE = 'chat_completion';
export const DECISION_TASK_TYPE = 'decision';

/**
 * The task types an inference endpoint can have: Elasticsearch has `decision`, which its client's
 * types lack. Remove `DECISION_TASK_TYPE` here once the client's `InferenceTaskType` includes it.
 */
export type InferenceTaskType = EsInferenceTaskType | typeof DECISION_TASK_TYPE;

/**
 * Version of the internal inference endpoint HTTP API (`/internal/_inference/*`).
 */
export const INFERENCE_ENDPOINT_INTERNAL_API_VERSION = '1';

export interface InferenceEndpointRequestBody {
  config: {
    inferenceId: string;
    provider: string;
    taskType: string;
    providerConfig?: Record<string, unknown>;
    taskTypeConfig?: Record<string, unknown>;
    headers?: Record<string, string>;
  };
  secrets: {
    providerSecrets?: Record<string, unknown>;
  };
}

/**
 * Constants for all default (preconfigured) inference endpoints.
 */
export const defaultInferenceEndpoints = {
  JINAv5: '.jina-embeddings-v5-text-small',
  ELSER: '.elser-2-elasticsearch',
  ELSER_IN_EIS_INFERENCE_ID: '.elser-2-elastic',
  MULTILINGUAL_E5_SMALL: '.multilingual-e5-small-elasticsearch',
  KIBANA_DEFAULT_CHAT_COMPLETION: '.anthropic-claude-4.6-sonnet-chat_completion',
  OPENAI_GPT_5_2: '.openai-gpt-5.2-chat_completion',
  OPENAI_GPT_5_4: '.openai-gpt-5.4-chat_completion',
  OPENAI_GPT_6_LUNA: '.openai-gpt-6-luna-chat_completion',
  OPENAI_GPT_6_LUNA_PRO: '.openai-gpt-6-luna-pro-chat_completion',
  OPENAI_GPT_6_SOL: '.openai-gpt-6-sol-chat_completion',
  OPENAI_GPT_OSS_120B: '.openai-gpt-oss-120b-chat_completion',
  ANTHROPIC_CLAUDE_4_6_OPUS: '.anthropic-claude-4.6-opus-chat_completion',
  ANTHROPIC_CLAUDE_4_6_SONNET: '.anthropic-claude-4.6-sonnet-chat_completion',
  ANTHROPIC_CLAUDE_5_5_OPUS: '.anthropic-claude-5.5-opus-chat_completion',
  ANTHROPIC_CLAUDE_5_5_SONNET: '.anthropic-claude-5.5-sonnet-chat_completion',
} as const;

/**
 * Constants for relevant inference providers
 */
export enum InferenceEndpointProvider {
  /** Elastic (on EIS) */
  Elastic = 'elastic',
  /** Claude on bedrock */
  AmazonBedrock = 'amazonbedrock',
  /** Azure OpenAI */
  AzureOpenAI = 'azureopenai',
  /** Gemini */
  GoogleVertexAI = 'googlevertexai',
  /** Open AI */
  OpenAI = 'openai',
}

export const elasticModelIds = {
  RainbowSprinkles: 'rainbow-sprinkles',
} as const;

export interface CspRegion {
  csp: string;
  region: string;
  geo?: string;
  region_display_name?: string;
}

/** A region entry that carries only a geographic zone with no CSP/region detail. */
export interface GeoOnlyRegion {
  geo: string;
}

/** Union of all region entry shapes returned by the EIS metadata.regions field. */
export type EisRegion = CspRegion | GeoOnlyRegion;

/**
 * Model capabilities advertised by EIS for chat completion endpoints.
 */
export interface EisInferenceEndpointCapabilities {
  reasoning?: {
    supported_effort_levels?: string[];
    default_effort_level?: string;
  };
  context_window?: {
    max_input_tokens?: number;
    max_output_tokens?: number;
  };
  /**
   * Present only when this endpoint rejects caller-authored messages.
   * The only value is `required`. An omitted block means templates are optional.
   */
  templates?: {
    policy: 'required';
  };
}

export type EisInferenceEndpointMetadata = {
  heuristics?: {
    properties?: string[];
    status?: string;
    release_date?: string;
    end_of_life_date?: string;
  } & Record<string, unknown>;
  display?: {
    name?: string;
    model_creator?: string;
  } & Record<string, unknown>;
  regions?: EisRegion[];
  denied_by_region_policy?: boolean;
  capabilities?: EisInferenceEndpointCapabilities;
} & Record<string, unknown>;
