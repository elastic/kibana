/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { fromJSONSchema } from '@kbn/zod/v4/from_json_schema';
import type { Logger } from '@kbn/logging';
import type { ToolCall, ToolOptions, UnvalidatedToolCall } from '@kbn/inference-common';
import { ToolChoiceType } from '@kbn/inference-common';
import type { ToolCallOfToolOptions } from '@kbn/inference-common';
import {
  createToolNotFoundError,
  createToolValidationError,
} from '../../common/chat_complete/errors';
import { repairJsonEncodedArguments } from './repair_json_encoded_arguments';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Models sometimes end valid JSON with one extra `}`. Parses the arguments with that single final
 * brace removed, and returns the result only if it is a plain object. Nothing else is repaired.
 */
const parseWithoutExtraTrailingBrace = (args: string): Record<string, unknown> | undefined => {
  const trimmed = args.trimEnd();
  if (!trimmed.endsWith('}')) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed.slice(0, -1));
    return isPlainObject(parsed) ? parsed : undefined;
  } catch (error) {
    return undefined;
  }
};

export function validateToolCalls<TToolOptions extends ToolOptions>({
  toolCalls,
  toolChoice,
  tools,
  logger,
}: TToolOptions & {
  toolCalls: UnvalidatedToolCall[];
  logger: Pick<Logger, 'debug'>;
}): ToolCallOfToolOptions<TToolOptions>[];

export function validateToolCalls({
  toolCalls,
  toolChoice,
  tools,
  logger,
}: ToolOptions & { toolCalls: UnvalidatedToolCall[]; logger: Pick<Logger, 'debug'> }): ToolCall[] {
  if (toolCalls.length && toolChoice === ToolChoiceType.none) {
    throw createToolValidationError(
      `tool_choice was "none" but ${toolCalls
        .map((toolCall) => toolCall.function.name)
        .join(', ')} was/were called`,
      { toolCalls }
    );
  }

  return toolCalls.map((toolCall) => {
    const tool = tools?.[toolCall.function.name];

    if (!tool) {
      throw createToolNotFoundError({
        name: toolCall.function.name,
        args: toolCall.function.arguments,
      });
    }

    const toolSchema = tool.schema ?? { type: 'object', properties: {} };

    let serializedArguments: Record<string, unknown>;

    try {
      serializedArguments = JSON.parse(toolCall.function.arguments);
    } catch (error) {
      const repairedArguments = parseWithoutExtraTrailingBrace(toolCall.function.arguments);
      if (!repairedArguments) {
        throw createToolValidationError(`Failed parsing arguments for ${toolCall.function.name}`, {
          name: toolCall.function.name,
          arguments: toolCall.function.arguments,
          toolCalls: [toolCall],
        });
      }
      logger.debug(
        () =>
          `Removed an extra trailing brace from the arguments of ${toolCall.function.name} (${toolCall.toolCallId})`
      );
      serializedArguments = repairedArguments;
    }

    try {
      // ToolSchema is compatible with JsonSchema but TypeScript can't infer
      // the recursive type compatibility, so we assert it as Record<string, unknown>
      const zodSchema = fromJSONSchema(toolSchema as unknown as Record<string, unknown>);
      if (zodSchema) {
        const firstAttempt = zodSchema.safeParse(serializedArguments);
        if (!firstAttempt.success) {
          const repair = repairJsonEncodedArguments(serializedArguments, zodSchema);
          if (!repair) {
            throw firstAttempt.error;
          }
          logger.debug(
            () =>
              `Repaired JSON-encoded arguments of ${toolCall.function.name} (${
                toolCall.toolCallId
              }) at: ${repair.repairedPaths.join(', ')}`
          );
          serializedArguments = repair.repaired as Record<string, unknown>;
        }
      }
    } catch (error) {
      const errorMessage =
        error instanceof z.ZodError
          ? error?.issues?.map((e) => `${e.path.join('.')}: ${e.message}`).join(', ')
          : error instanceof Error
            ? error.message
            : 'Unknown validation error';

      throw createToolValidationError(
        `Tool call arguments for ${toolCall.function.name} (${toolCall.toolCallId}) were invalid`,
        {
          name: toolCall.function.name,
          errorsText: errorMessage,
          arguments: toolCall.function.arguments,
          toolCalls,
        }
      );
    }

    return {
      toolCallId: toolCall.toolCallId,
      function: {
        name: toolCall.function.name,
        arguments: serializedArguments,
      },
    };
  });
}
