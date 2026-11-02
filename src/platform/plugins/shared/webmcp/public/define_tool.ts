/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  DEFAULT_TOOL_LIMITS,
  TOOL_ERROR_CODES,
  type ToolAnnotations,
  type ToolAvailability,
  type ToolDefinition,
  type ToolExample,
  type ToolExecutionOptions,
  type ToolLimits,
  type ToolOutcome,
} from './types';

/**
 * The data half of a definition. Functions and Zod schemas are typed by
 * `DefineToolInput` and passed through untouched; this schema validates and
 * defaults everything else.
 */
const metadataSchema = lazySchema(() =>
  z.object({
    name: z
      .string()
      .regex(
        /^[a-z][a-z0-9_]{2,63}$/,
        'must be snake_case, 3-64 characters, starting with a letter'
      ),
    description: z.string().trim().min(1, 'must not be empty'),
    annotations: z
      .object({
        /** Required so a tool's effect class is never implicit. */
        readOnlyHint: z.boolean(),
        consequentialHint: z.boolean().optional(),
        untrustedContentHint: z.boolean().default(false),
        // This plugin exists for developer agents; default to the debugging route.
        debugging: z.boolean().default(true),
      })
      .transform(
        (annotations): ToolAnnotations => ({
          ...annotations,
          consequentialHint: annotations.consequentialHint ?? !annotations.readOnlyHint,
        })
      ),
    limits: z
      .object({
        deadlineMs: z.number().int().positive().default(DEFAULT_TOOL_LIMITS.deadlineMs),
        maxInputBytes: z.number().int().positive().default(DEFAULT_TOOL_LIMITS.maxInputBytes),
        maxOutputBytes: z.number().int().positive().default(DEFAULT_TOOL_LIMITS.maxOutputBytes),
      })
      .prefault({}),
    examples: z
      .array(
        z.object({
          name: z.string().min(1),
          input: z.unknown(),
          expect: z.discriminatedUnion('ok', [
            z.object({ ok: z.literal(true) }).strict(),
            z.object({ ok: z.literal(false), code: z.enum(TOOL_ERROR_CODES) }).strict(),
          ]),
        })
      )
      .default([]),
  })
);

type ToolMetadataInput = z.input<typeof metadataSchema>;

export interface DefineToolInput<TCtx, TInput, TOutput> extends ToolMetadataInput {
  input: z.ZodType<TInput>;
  output: z.ZodType<TOutput>;
  availability?: (ctx: TCtx) => ToolAvailability;
  authorize?: (ctx: TCtx, input: TInput) => ToolAvailability;
  handler: (
    ctx: TCtx,
    input: TInput,
    options: ToolExecutionOptions
  ) => Promise<ToolOutcome<TOutput>> | ToolOutcome<TOutput>;
}

/**
 * Builds a tool definition with defaults applied. Throws on invalid metadata
 * at definition time, which is module-load time for adopters, so a mistake
 * fails the adopter's own tests rather than the agent's call.
 */
export function defineTool<TCtx, TInput, TOutput>(
  def: DefineToolInput<TCtx, TInput, TOutput>
): ToolDefinition<TCtx, TInput, TOutput> {
  const metadata = metadataSchema.safeParse(def);
  if (!metadata.success) {
    throw new Error(
      `webmcp: invalid definition for tool "${def.name}":\n${z.prettifyError(metadata.error)}`
    );
  }

  const { name, description, annotations, limits, examples } = metadata.data;
  return {
    name,
    description,
    annotations,
    limits: limits as ToolLimits,
    examples: examples as ToolExample[],
    input: def.input,
    output: def.output,
    availability: def.availability ?? (() => ({ status: 'available' })),
    authorize: def.authorize,
    handler: def.handler,
  };
}
