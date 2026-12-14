/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import { defineTool } from '../define_tool';
import type { ToolDefinition, ToolLimits } from '../types';

/** A minimal adopter-style context: the tool only sees this interface. */
export interface SampleCtx {
  available: boolean;
  allowed: boolean;
  /** Milliseconds the handler takes; the handler observes `signal`. */
  delayMs: number;
  calls: Array<{ id: string }>;
}

export const makeSampleCtx = (overrides: Partial<SampleCtx> = {}): SampleCtx => ({
  available: true,
  allowed: true,
  delayMs: 0,
  calls: [],
  ...overrides,
});

interface SampleInput {
  id: string;
  echo?: string;
}
interface SampleOutput {
  seen: string;
  echo?: string;
}

export const sampleTool = (
  limits: Partial<ToolLimits> = {}
): ToolDefinition<SampleCtx, SampleInput, SampleOutput> =>
  defineTool<SampleCtx, SampleInput, SampleOutput>({
    name: 'sample_read',
    description: 'Record an id on the context and echo it back.',
    input: z.object({ id: z.string().min(1), echo: z.string().optional() }).strict(),
    output: z.object({ seen: z.string(), echo: z.string().optional() }).strict(),
    annotations: { readOnlyHint: true },
    limits,
    availability: (ctx) =>
      ctx.available ? { status: 'available' } : { status: 'unavailable', reason: 'sample off' },
    authorize: (ctx) =>
      ctx.allowed ? { status: 'available' } : { status: 'unavailable', reason: 'sample denied' },
    handler: async (ctx, input, { signal, markApplied }) => {
      ctx.calls.push({ id: input.id });
      markApplied();
      if (ctx.delayMs > 0) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, ctx.delayMs);
          signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              reject(new Error('aborted'));
            },
            { once: true }
          );
        });
      }
      return { ok: true, data: { seen: input.id, ...(input.echo ? { echo: input.echo } : {}) } };
    },
    examples: [
      { name: 'ok', input: { id: 'a' }, expect: { ok: true } },
      { name: 'empty id', input: { id: '' }, expect: { ok: false, code: 'invalid_input' } },
    ],
  });
