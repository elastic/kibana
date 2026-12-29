/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defer, switchMap, identity } from 'rxjs';
import type { Observable } from 'rxjs';
import type { Logger } from '@kbn/logging';
import type {
  FunctionCallingMode,
  Message,
  ToolOptions,
  ChatCompleteMetadata,
  ChatCompletionChunkEvent,
  ChatCompletionTokenCountEvent,
  ChatCompletionReasoning,
  ChatCompleteCacheControl,
  ChatCompleteTemplate,
} from '@kbn/inference-common';
import { InferenceEndpointProvider } from '@kbn/inference-common';
import { eventSourceStreamIntoObservable } from '../../../util/event_source_stream_into_observable';
import {
  processOpenAIStream,
  emitTokenCountEstimateIfMissing,
  messagesToOpenAI,
  toolsToOpenAI,
  toolChoiceToOpenAI,
} from '../openai';
import {
  parseInlineFunctionCalls,
  wrapWithSimulatedFunctionCalling,
} from '../../simulated_function_calling';
import { getTemperatureIfValid } from '../../utils/get_temperature';
import type { OutputTokenLimit } from '../../utils/get_output_token_limit';
import { getOutputTokenLimit } from '../../utils/get_output_token_limit';
import type { InferenceEndpointExecutor } from '../../utils/inference_endpoint_executor';
import { ensureToolsWhenHistoryHasToolUse } from '../../utils/ensure_tools_when_history_has_tool_use';
import { resolveChatCompletionReasoning } from '../../utils/resolve_chat_completion_reasoning';
import { sanitizeToolSchemasForVertex } from '../../utils/sanitize_tool_schemas_for_vertex';
import type { InferenceEndpointRequest } from './types';

export interface InferenceEndpointAdapterChatCompleteOptions {
  executor: InferenceEndpointExecutor;
  messages: Message[];
  logger: Logger;
  system?: string;
  functionCalling?: FunctionCallingMode;
  temperature?: number;
  /**
   * Maximum number of tokens the model may generate.
   * Omitted from the request when unset.
   */
  maxTokens?: number;
  /**
   * Hard ceiling from the stack connector's `config.maxTokens`, when the endpoint was resolved
   * from one. Lowers a larger `maxTokens` and applies when none is given.
   */
  connectorMaxTokens?: number;
  reasoning?: ChatCompletionReasoning;
  modelName?: string;
  // Endpoint model identity is authoritative for parameter support.
  endpointModelId?: string;
  provider?: string;
  abortSignal?: AbortSignal;
  metadata?: ChatCompleteMetadata;
  stream?: boolean;
  timeout?: number;
  tools?: ToolOptions['tools'];
  toolChoice?: ToolOptions['toolChoice'];
  cacheControl?: ChatCompleteCacheControl;
  sessionId?: string;
  /**
   * When set, the request body is `{ template }` and messages/tools are omitted.
   * EIS renders the prompt. Caller-supplied messages are rejected for these models.
   */
  template?: ChatCompleteTemplate;
}

export const inferenceEndpointAdapter = {
  chatComplete: (
    options: InferenceEndpointAdapterChatCompleteOptions
  ): Observable<ChatCompletionChunkEvent | ChatCompletionTokenCountEvent> => {
    const {
      executor,
      system,
      messages,
      toolChoice,
      tools,
      functionCalling,
      temperature,
      maxTokens,
      connectorMaxTokens,
      reasoning,
      modelName,
      endpointModelId,
      provider,
      logger,
      abortSignal,
      timeout,
      metadata,
      cacheControl,
      sessionId,
      template,
    } = options;

    const outputTokenLimit = getOutputTokenLimit(maxTokens, {
      modelName,
      modelId: endpointModelId,
      alwaysMaxCompletionTokens: true,
      connectorMaxTokens,
    });

    if (template) {
      const request = {
        ...getTemperatureIfValid(temperature, { modelId: endpointModelId ?? modelName }),
        ...outputTokenLimit,
        template,
      };
      return defer(() =>
        executor.invoke({
          body: request,
          signal: abortSignal,
          metadata,
          timeout,
        })
      ).pipe(
        switchMap((stream) => eventSourceStreamIntoObservable(stream)),
        processOpenAIStream({ allowNullObjectWithChoices: true })
      );
    }

    const useSimulatedFunctionCalling = functionCalling === 'simulated';

    const sanitizedTools =
      provider === InferenceEndpointProvider.GoogleVertexAI
        ? sanitizeToolSchemasForVertex(tools)
        : tools;

    const request = createEndpointRequest({
      system,
      messages,
      toolChoice,
      tools: sanitizedTools,
      simulatedFunctionCalling: useSimulatedFunctionCalling,
      temperature,
      outputTokenLimit,
      reasoning,
      modelName,
      endpointModelId,
      provider,
      cacheControl,
      sessionId,
      logger,
    });

    return defer(() =>
      executor.invoke({
        body: request as unknown as Record<string, unknown>,
        signal: abortSignal,
        metadata,
        timeout,
      })
    ).pipe(
      switchMap((stream) => eventSourceStreamIntoObservable(stream)),
      // Elasticsearch's Anthropic stream emits valid OpenAI-compatible chunks with `object: null`.
      processOpenAIStream({ allowNullObjectWithChoices: true }),
      emitTokenCountEstimateIfMissing({ request, logger }),
      useSimulatedFunctionCalling ? parseInlineFunctionCalls({ logger }) : identity
    );
  },
};

const createEndpointRequest = ({
  system,
  messages,
  toolChoice,
  tools,
  simulatedFunctionCalling,
  temperature,
  outputTokenLimit,
  reasoning,
  modelName,
  endpointModelId,
  provider,
  cacheControl,
  sessionId,
  logger,
}: {
  system?: string;
  messages: Message[];
  toolChoice?: ToolOptions['toolChoice'];
  tools?: ToolOptions['tools'];
  simulatedFunctionCalling: boolean;
  temperature?: number;
  outputTokenLimit: OutputTokenLimit;
  reasoning?: ChatCompletionReasoning;
  modelName?: string;
  endpointModelId?: string;
  provider?: string;
  cacheControl?: ChatCompleteCacheControl;
  sessionId?: string;
  logger?: Logger;
}): InferenceEndpointRequest => {
  const temperatureOptions = getTemperatureIfValid(temperature, {
    modelId: endpointModelId ?? modelName,
  });
  const eisFields: Pick<InferenceEndpointRequest, 'cache_control' | 'session_id'> = {};
  if (
    (cacheControl !== undefined || sessionId !== undefined) &&
    provider === InferenceEndpointProvider.Elastic
  ) {
    if (cacheControl !== undefined) {
      eisFields.cache_control = cacheControl;
    }
    if (sessionId !== undefined) {
      eisFields.session_id = sessionId;
    }
  }

  if (simulatedFunctionCalling) {
    const wrapped = wrapWithSimulatedFunctionCalling({
      system,
      messages,
      toolChoice,
      tools,
    });
    const resolvedReasoning = resolveChatCompletionReasoning({
      reasoning,
      hasNativeTools: false,
      model: endpointModelId ?? modelName,
    });
    return {
      ...temperatureOptions,
      ...outputTokenLimit,
      ...eisFields,
      model: modelName,
      messages: messagesToOpenAI({ system: wrapped.system, messages: wrapped.messages }),
      ...(resolvedReasoning ? { reasoning: resolvedReasoning } : {}),
    };
  }

  const toolsForRequest = ensureToolsWhenHistoryHasToolUse({ tools, messages });
  const openAiTools = toolsToOpenAI(toolsForRequest);
  const hasTools = Array.isArray(openAiTools) && openAiTools.length > 0;
  const resolvedReasoning = resolveChatCompletionReasoning({
    reasoning,
    hasNativeTools: hasTools,
    model: endpointModelId ?? modelName,
    isEis: provider === InferenceEndpointProvider.Elastic,
  });

  return {
    ...temperatureOptions,
    ...outputTokenLimit,
    ...eisFields,
    model: modelName,
    messages: messagesToOpenAI({ system, messages }),
    ...(hasTools
      ? {
          tool_choice: toolChoiceToOpenAI(toolChoice, {
            modelId: endpointModelId ?? modelName,
            logger,
          }),
          tools: openAiTools,
        }
      : {}),
    ...(resolvedReasoning ? { reasoning: resolvedReasoning } : {}),
  };
};
