/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { filter, map, tap, defer } from 'rxjs';
import type { ToolChoice } from '@aws-sdk/client-bedrock-runtime';
import type { Message } from '@kbn/inference-common';
import {
  MessageRole,
  createInferenceInternalError,
  normalizeMaxTokens,
  ToolChoiceType,
} from '@kbn/inference-common';
import { toUtf8 } from '@smithy/util-utf8';
import type {
  ConverseResponse,
  ModelStreamErrorException,
  ToolResultContentBlock,
} from '@aws-sdk/client-bedrock-runtime';
import { isPopulatedObject } from '@kbn/ml-is-populated-object';
import { isPlainObject } from 'lodash';
import type { Readable } from 'stream';
import type { InferenceConnectorAdapter } from '../../types';
import { handleConnectorDataResponse, handleConnectorStreamResponse } from '../../utils';
import type { BedRockImagePart, BedRockMessage, BedRockToolUsePart } from './types';
import { serdeEventstreamIntoObservable } from './serde_eventstream_into_observable';
import type { ConverseCompletionChunk } from './process_completion_chunks';
import { processConverseCompletionChunks } from './process_completion_chunks';
import { processConverseResponse } from './process_converse_response';
import { addNoToolUsageDirective } from './prompts';
import { toolChoiceToConverse, toolsToConverseBedrock } from './convert_tools';
import { getClaudeModelKey } from '../../utils/claude_model_key';
import { getTemperatureIfValid } from '../../utils/get_temperature';
import { resolveToolChoice } from '../../utils/forced_tool_choice';

// Assume newer versions in each family retain support for request-level cache_control.
// See "Automatic caching" in https://docs.aws.amazon.com/bedrock/latest/userguide/prompt-caching.html
const automaticCachingMinVersions = new Map<string, readonly [major: number, minor: number]>([
  ['haiku', [4, 5]],
  ['sonnet', [4, 6]],
  ['opus', [4, 7]],
]);

const supportsAutomaticCaching = (modelId?: string): boolean => {
  const modelKey = modelId && getClaudeModelKey(modelId);
  if (!modelKey) {
    return false;
  }

  const [family, major, minor = '0'] = modelKey.split('-');
  const minimum = automaticCachingMinVersions.get(family);
  if (!minimum) {
    return false;
  }

  const [minMajor, minMinor] = minimum;
  return Number(major) > minMajor || (Number(major) === minMajor && Number(minor) >= minMinor);
};

export const bedrockClaudeAdapter: InferenceConnectorAdapter = {
  chatComplete: ({
    executor,
    system = 'You are a helpful assistant for Elastic.',
    messages,
    toolChoice,
    tools,
    temperature = 0,
    maxTokens,
    modelName,
    cacheControl,
    logger,
    abortSignal,
    metadata,
    timeout,
    maxContentLength,
    stream = false,
  }) => {
    const normalizedMaxTokens = normalizeMaxTokens(maxTokens);
    const noToolUsage = toolChoice === ToolChoiceType.none;
    const hasToolUseMessages = messages.some(
      (m) =>
        m.role === MessageRole.Tool || (m.role === MessageRole.Assistant && m.toolCalls?.length)
    );

    const converseMessages = messagesToBedrock(messages).map((message) => ({
      role: message.role,
      content: message.rawContent,
    }));
    const systemMessage = noToolUsage
      ? [{ text: addNoToolUsageDirective(system) }]
      : [{ text: system }];
    const bedRockTools =
      noToolUsage && !hasToolUseMessages ? [] : toolsToConverseBedrock(tools, messages);
    const connector = executor.getConnector();
    const modelId = modelName ?? connector.config?.defaultModel;
    let actionToolChoice: ToolChoice | undefined;
    if (noToolUsage && bedRockTools?.length) {
      // Bedrock/Claude does not support a true "none" tool choice. If we include tool config
      // (e.g. because the conversation contains tool use/result messages), we must still send a
      // valid Bedrock toolChoice. The system directive prevents new tool usage in that case.
      actionToolChoice = toolChoiceToConverse(ToolChoiceType.auto);
    } else {
      actionToolChoice = toolChoiceToConverse(
        resolveToolChoice({
          toolChoice,
          modelId,
          logger,
        })
      );
    }

    const subActionParams = {
      system: systemMessage,
      messages: converseMessages,
      tools: bedRockTools?.length ? bedRockTools : undefined,
      toolChoice: actionToolChoice,
      ...(cacheControl && supportsAutomaticCaching(modelId) && { cacheControl }),
      ...getTemperatureIfValid(temperature, { connector, modelName }),
      model: modelName,
      stopSequences: ['\n\nHuman:'],
      signal: abortSignal,
      ...(typeof timeout === 'number' && isFinite(timeout) ? { timeout } : {}),
      ...(typeof maxContentLength === 'number' && isFinite(maxContentLength)
        ? { maxContentLength }
        : {}),
      ...(normalizedMaxTokens !== undefined ? { maxTokens: normalizedMaxTokens } : {}),
    };

    const connectorResult$ = defer(async () => {
      return executor.invoke({
        subAction: stream ? 'converseStream' : 'converse',
        subActionParams,
      });
    });

    if (stream) {
      return connectorResult$.pipe(
        map((res) => {
          const result = res.data as { stream: Readable };
          return { ...res, data: result?.stream };
        }),
        handleConnectorStreamResponse({ processStream: serdeEventstreamIntoObservable }),
        tap((eventData) => {
          if (
            isPopulatedObject<'modelStreamErrorException', ModelStreamErrorException>(eventData, [
              'modelStreamErrorException',
            ])
          ) {
            throw createInferenceInternalError(eventData.modelStreamErrorException.originalMessage);
          }
        }),
        filter((value) => {
          return typeof value === 'object' && !!value;
        }),
        map((message) => {
          const key = Object.keys(message)[0];
          if (key && isPopulatedObject<string, { body: Uint8Array }>(message, [key])) {
            return {
              type: key,
              body: JSON.parse(toUtf8(message[key].body)),
            } as ConverseCompletionChunk;
          }
        }),
        filter((value): value is ConverseCompletionChunk => !!value),
        processConverseCompletionChunks(modelName)
      );
    } else {
      return connectorResult$.pipe(
        handleConnectorDataResponse({
          parseData: (data) => data as ConverseResponse,
        }),
        processConverseResponse(modelName)
      );
    }
  },
};

const messagesToBedrock = (messages: Message[]): BedRockMessage[] => {
  const converseMessages: BedRockMessage[] = messages.flatMap((message): BedRockMessage[] => {
    switch (message.role) {
      case MessageRole.User: {
        const rawContent: BedRockMessage['rawContent'] = [];
        const contentArr =
          typeof message.content === 'string' ? [message.content] : message.content;
        for (const contentPart of contentArr) {
          if (typeof contentPart === 'string') {
            if (contentPart.trim().length > 0) {
              rawContent.push({ text: contentPart });
            }
          } else if (contentPart.type === 'text') {
            if (contentPart.text.trim().length > 0) {
              rawContent.push({ text: contentPart.text });
            }
          } else if (contentPart.source?.data && contentPart.source?.mimeType) {
            const format = contentPart.source.mimeType.split(
              '/'
            )[1] as BedRockImagePart['image']['format'];
            rawContent.push({
              image: {
                format,
                source: {
                  bytes: Buffer.from(contentPart.source.data, 'base64'),
                },
              },
            });
          }
        }

        // Bedrock requires at least one content block per message.
        if (rawContent.length === 0) {
          return [];
        }

        return [
          {
            role: 'user',
            rawContent,
          },
        ];
      }
      case MessageRole.Assistant: {
        const rawContent: BedRockMessage['rawContent'] = [];
        if (typeof message.content === 'string' && message.content.trim().length > 0) {
          rawContent.push({ text: message.content });
        }
        if (message.toolCalls) {
          for (const toolCall of message.toolCalls) {
            rawContent.push({
              toolUse: {
                toolUseId: toolCall.toolCallId,
                name: toolCall.function.name,
                input: ('arguments' in toolCall.function
                  ? toolCall.function.arguments
                  : {}) as BedRockToolUsePart['toolUse']['input'],
              },
            });
          }
        }

        // Bedrock requires at least one content block per message.
        if (rawContent.length === 0) {
          return [];
        }

        return [
          {
            role: 'assistant',
            rawContent,
          },
        ];
      }
      case MessageRole.Tool: {
        const contentArr: ToolResultContentBlock[] = [];
        if (typeof message.response === 'string') {
          contentArr.push({ text: message.response });
        } else {
          // It currently accepts only objects, see - https://github.com/aws/aws-sdk-js-v3/issues/7330
          if (isPlainObject(message.response)) {
            contentArr.push({
              json: message.response as ToolResultContentBlock.JsonMember['json'],
            });
          } else {
            throw createInferenceInternalError(
              `Unsupported tool response type for toolCallId "${message.toolCallId}"; expected string or plain object`
            );
          }
        }

        return [
          {
            role: 'user',
            rawContent: [
              {
                toolResult: {
                  toolUseId: message.toolCallId,
                  content: contentArr,
                },
              },
            ],
          },
        ];
      }
    }
  });

  // Combine consecutive user tool result messages into a single message. This format is required by Bedrock.
  const combinedConverseMessages = converseMessages.reduce<BedRockMessage[]>((acc, curr) => {
    const lastMessage = acc[acc.length - 1];

    if (
      lastMessage &&
      lastMessage.role === 'user' &&
      lastMessage.rawContent?.some((c) => 'toolResult' in c) &&
      curr.role === 'user'
    ) {
      lastMessage.rawContent = lastMessage.rawContent.concat(curr.rawContent ?? []);
    } else {
      acc.push(curr);
    }

    return acc;
  }, []);

  return combinedConverseMessages;
};
