/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type OpenAI from 'openai';
import type { OperatorFunction } from 'rxjs';
import { defer, identity } from 'rxjs';
import type {
  ChatCompletionChunkEvent,
  ChatCompletionTokenCountEvent,
} from '@kbn/inference-common';
import { eventSourceStreamIntoObservable } from '../../../util/event_source_stream_into_observable';
import type { InferenceConnectorAdapter } from '../../types';
import {
  parseInlineFunctionCalls,
  wrapWithSimulatedFunctionCalling,
} from '../../simulated_function_calling';
import {
  isNativeFunctionCallingSupported,
  handleConnectorStreamResponse,
  handleConnectorDataResponse,
  ensureToolsWhenHistoryHasToolUse,
  pickConnectorTelemetryForConnector,
} from '../../utils';
import type { OpenAIRequest } from './types';
import { messagesToOpenAI, toolsToOpenAI, toolChoiceToOpenAI } from './to_openai';
import { processOpenAIStream } from './process_openai_stream';
import { processOpenAIResponse } from './process_openai_response';
import { emitTokenCountEstimateIfMissing } from './emit_token_count_if_missing';
import { getTemperatureIfValid } from '../../utils/get_temperature';
import { getOutputTokenLimit } from '../../utils/get_output_token_limit';
import { resolveOpenAIReasoningEffort } from '../../utils/resolve_chat_completion_reasoning';

export const openAIAdapter: InferenceConnectorAdapter = {
  chatComplete: ({
    executor,
    system,
    messages,
    toolChoice,
    tools,
    temperature = 0,
    maxTokens,
    functionCalling = 'auto',
    modelName: modelName,
    reasoning,
    logger,
    abortSignal,
    metadata,
    timeout,
    maxContentLength,
    stream = false,
  }) => {
    const connector = executor.getConnector();

    const useSimulatedFunctionCalling =
      functionCalling === 'auto'
        ? !isNativeFunctionCallingSupported(connector)
        : functionCalling === 'simulated';

    const outputTokenLimit = getOutputTokenLimit(maxTokens, { connector, modelName });

    let request: OpenAIRequest;

    if (useSimulatedFunctionCalling) {
      const wrapped = wrapWithSimulatedFunctionCalling({
        system,
        messages,
        toolChoice,
        tools,
      });
      request = {
        stream,
        ...getTemperatureIfValid(temperature, { connector, modelName }),
        ...outputTokenLimit,
        model: modelName,
        messages: messagesToOpenAI({ system: wrapped.system, messages: wrapped.messages }),
      };
    } else {
      const toolsForRequest = ensureToolsWhenHistoryHasToolUse({ tools, messages });
      const openAiTools = toolsToOpenAI(toolsForRequest);
      const hasTools = Array.isArray(openAiTools) && openAiTools.length > 0;
      const modelId = modelName ?? connector.config?.defaultModel;
      const reasoningEffort = resolveOpenAIReasoningEffort({
        hasNativeTools: hasTools,
        model: modelId,
      });

      if (reasoningEffort && ((reasoning?.effort ?? 'none') !== 'none' || reasoning?.enabled)) {
        logger.debug(
          `Overriding the requested reasoning with reasoning_effort "${reasoningEffort}": model "${modelId}" rejects native tools at any other effort`
        );
      }

      request = {
        stream,
        ...getTemperatureIfValid(temperature, { connector, modelName }),
        ...outputTokenLimit,
        model: modelName,
        messages: messagesToOpenAI({ system, messages }),
        ...(hasTools
          ? {
              tool_choice: toolChoiceToOpenAI(toolChoice, {
                connector,
                tools: toolsForRequest,
                modelId,
                logger,
              }),
              tools: openAiTools,
            }
          : {}),
        ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
      };
    }

    const connectorResult$ = defer(() => {
      return executor.invoke({
        subAction: 'stream',
        subActionParams: {
          body: JSON.stringify(request),
          signal: abortSignal,
          stream,
          ...(metadata?.connectorTelemetry
            ? {
                telemetryMetadata: pickConnectorTelemetryForConnector(metadata.connectorTelemetry),
              }
            : {}),
          ...(typeof timeout === 'number' && isFinite(timeout) ? { timeout } : {}),
          ...(typeof maxContentLength === 'number' && isFinite(maxContentLength)
            ? { maxContentLength }
            : {}),
        },
      });
    });

    type ChatEvent = ChatCompletionChunkEvent | ChatCompletionTokenCountEvent;
    const passThrough: OperatorFunction<ChatEvent, ChatEvent> = identity;

    if (stream) {
      return connectorResult$.pipe(
        handleConnectorStreamResponse({ processStream: eventSourceStreamIntoObservable }),
        processOpenAIStream(),
        emitTokenCountEstimateIfMissing({ request, logger }),
        useSimulatedFunctionCalling ? parseInlineFunctionCalls({ logger }) : passThrough
      );
    } else {
      return connectorResult$.pipe(
        handleConnectorDataResponse({
          parseData: (data) => data as OpenAI.ChatCompletion,
        }),
        processOpenAIResponse({ capRequested: Object.keys(outputTokenLimit).length > 0 }),
        emitTokenCountEstimateIfMissing({ request, logger }),
        useSimulatedFunctionCalling ? parseInlineFunctionCalls({ logger }) : passThrough
      );
    }
  },
};
