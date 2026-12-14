/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { anySignal, createDeadline, whenAborted } from './signals';
import type {
  ToolDefinition,
  ToolEffect,
  ToolErrorCode,
  ToolFailure,
  ToolLifecycleEvent,
  ToolOutcome,
  ToolResult,
} from './types';

export interface ExecuteOptions {
  signal?: AbortSignal;
  callId?: string;
  onEvent?: (event: ToolLifecycleEvent) => void;
  /** Injectable for deterministic tests. */
  now?: () => number;
}

const byteLength = (value: unknown): number => {
  const text = JSON.stringify(value);
  return text === undefined ? 0 : new TextEncoder().encode(text).length;
};

const newCallId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * Runs the full pipeline for one call, headlessly: validate → availability →
 * authorize → execute under deadline/signal → normalize → output budget.
 *
 * Guarantees, measured against P0 findings:
 * - never throws; every path returns a `ToolResult` object;
 * - never echoes raw input, raw errors or stacks in the envelope;
 * - a `void` or non-object handler return is an authored `internal` failure.
 */
export async function executeDefinition<TCtx, TInput, TOutput>(
  def: ToolDefinition<TCtx, TInput, TOutput>,
  ctx: TCtx,
  rawInput: unknown,
  options: ExecuteOptions = {}
): Promise<ToolResult<TOutput>> {
  const callId = options.callId ?? newCallId();
  const now = options.now ?? (() => Date.now());
  const startedAt = now();
  // Mutated from the handler's `markApplied` callback; kept in an object so
  // TypeScript does not narrow it to the initial value.
  const state: { effect: ToolEffect } = { effect: 'none' };
  /** Effect to report when the outcome was lost after the handler started. */
  const lostEffect = (): ToolEffect => (state.effect === 'applied' ? 'unknown' : 'none');

  const fail = (
    code: ToolErrorCode,
    message: string,
    hint?: string,
    effect: ToolEffect = state.effect
  ): ToolFailure => ({ ok: false, callId, code, effect, message, ...(hint ? { hint } : {}) });

  const finish = (result: ToolResult<TOutput>): ToolResult<TOutput> => {
    options.onEvent?.({
      type: 'call_end',
      tool: def.name,
      callId,
      ok: result.ok,
      ...(result.ok ? {} : { code: result.code, effect: result.effect }),
      durationMs: now() - startedAt,
    });
    return result;
  };

  options.onEvent?.({ type: 'call_start', tool: def.name, callId });

  try {
    // 1. Size, then shape. Validation messages are built from issue paths,
    //    never from the submitted values.
    if (byteLength(rawInput) > def.limits.maxInputBytes) {
      return finish(
        fail(
          'invalid_input',
          `Input exceeds ${def.limits.maxInputBytes} bytes when serialized.`,
          'Send fewer or shorter fields.'
        )
      );
    }
    const parsed = def.input.safeParse(rawInput);
    if (!parsed.success) {
      const paths = parsed.error.issues
        .map((issue) => (issue.path.length ? issue.path.join('.') : '(root)'))
        .filter((path, index, all) => all.indexOf(path) === index)
        .slice(0, 8);
      return finish(
        fail(
          'invalid_input',
          `Input does not match the tool schema at: ${paths.join(', ')}.`,
          'Check the inputSchema advertised for this tool and resend.'
        )
      );
    }
    const input = parsed.data;

    // 2. Context-level checks before any work.
    const availability = def.availability(ctx);
    if (availability.status === 'unavailable') {
      return finish(fail('unavailable', availability.reason));
    }
    if (def.authorize) {
      const decision = def.authorize(ctx, input);
      if (decision.status === 'unavailable') {
        return finish(fail('denied', decision.reason));
      }
    }
    if (options.signal?.aborted) {
      return finish(fail('cancelled', 'The call was cancelled before any work started.'));
    }

    // 3. Execute under the caller's signal combined with the deadline. The
    //    race guards against a handler that ignores its signal.
    const deadline = createDeadline(def.limits.deadlineMs);
    const signal = anySignal(
      options.signal ? [options.signal, deadline.signal] : [deadline.signal]
    );
    let outcome: ToolOutcome<TOutput> | undefined;
    try {
      await Promise.race([
        Promise.resolve(
          def.handler(ctx, input, {
            signal,
            callId,
            markApplied: () => {
              state.effect = 'applied';
            },
          })
        ).then((value) => {
          outcome = value;
        }),
        whenAborted(signal),
      ]);
    } catch {
      // Handler threw. Nothing from the error object reaches the envelope.
      return finish(fail('internal', 'The tool failed unexpectedly.', undefined, lostEffect()));
    } finally {
      deadline.clear();
    }

    if (outcome === undefined && signal.aborted) {
      return deadline.signal.aborted
        ? finish(
            fail(
              'deadline_exceeded',
              `The call did not complete within ${def.limits.deadlineMs} ms.`,
              'Inspect application state before retrying; the effect may have been applied.',
              lostEffect()
            )
          )
        : finish(
            fail('cancelled', 'The call was cancelled while running.', undefined, lostEffect())
          );
    }

    // 4. Normalize. A handler that returns nothing is a bug, not a success.
    if (!outcome || typeof outcome !== 'object' || typeof outcome.ok !== 'boolean') {
      return finish(fail('internal', 'The tool returned no result.', undefined, lostEffect()));
    }
    if (!outcome.ok) {
      const { code, effect, message, hint } = outcome;
      return finish({ ok: false, callId, code, effect, message, ...(hint ? { hint } : {}) });
    }
    const output = def.output.safeParse(outcome.data);
    if (!output.success) {
      return finish(
        fail(
          'internal',
          'The tool produced output outside its declared schema.',
          undefined,
          'applied'
        )
      );
    }
    const result: ToolResult<TOutput> = { ok: true, callId, data: output.data };

    // 5. Output budget applies to the whole envelope.
    if (byteLength(result) > def.limits.maxOutputBytes) {
      return finish(
        fail(
          'output_too_large',
          `The result exceeds ${def.limits.maxOutputBytes} bytes.`,
          'The effect was applied; request a narrower view.',
          'applied'
        )
      );
    }
    return finish(result);
  } catch {
    // Last resort: a bug in the pipeline itself still yields an envelope.
    return finish(fail('internal', 'The tool pipeline failed.', undefined, 'unknown'));
  }
}
