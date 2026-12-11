/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { toInputJsonSchema } from './catalog';
import { executeDefinition } from './pipeline';
import type { ToolDefinition } from './types';

export interface ConformanceOptions<TCtx> {
  /** A fresh fake context per case. */
  makeCtx: () => TCtx;
  /**
   * An input the schema accepts, for the generic cases (unknown key, abort,
   * oversize). Defaults to the first `ok: true` example's input.
   */
  validInput?: unknown;
}

/**
 * Jest preset that drives a definition through the headless pipeline. Call
 * it inside a test file; it declares its own `describe` block. Adopters
 * supply only `makeCtx` and the definition's `examples`.
 */
export function runToolConformance<TCtx, TInput, TOutput>(
  def: ToolDefinition<TCtx, TInput, TOutput>,
  { makeCtx, validInput }: ConformanceOptions<TCtx>
): void {
  const firstValid = def.examples.find((example) => example.expect.ok)?.input;
  const okInput = validInput ?? firstValid;

  describe(`webmcp conformance: ${def.name}`, () => {
    it('advertises a strict, representable input schema', () => {
      const schema = toInputJsonSchema(def);
      expect(schema.type).toBe('object');
      expect(schema.additionalProperties).toBe(false);
    });

    it('has at least one successful example', () => {
      expect(okInput).toBeDefined();
    });

    for (const example of def.examples) {
      it(`example: ${example.name}`, async () => {
        const result = await executeDefinition(def, makeCtx(), example.input, {
          callId: 'conformance',
        });
        expect(result.ok).toBe(example.expect.ok);
        if (!example.expect.ok && !result.ok) {
          expect(result.code).toBe(example.expect.code);
        }
      });
    }

    it('rejects an unknown input key before any work', async () => {
      if (okInput === undefined || typeof okInput !== 'object' || okInput === null) return;
      const result = await executeDefinition(def, makeCtx(), {
        ...okInput,
        __unknown_conformance_key: 1,
      });
      expect(result).toMatchObject({ ok: false, code: 'invalid_input', effect: 'none' });
    });

    it('rejects a non-object input', async () => {
      const result = await executeDefinition(def, makeCtx(), 'not-an-object');
      expect(result).toMatchObject({ ok: false, code: 'invalid_input', effect: 'none' });
    });

    it('rejects oversize input without running the handler', async () => {
      const padding = 'x'.repeat(def.limits.maxInputBytes + 1);
      const result = await executeDefinition(def, makeCtx(), { padding });
      expect(result).toMatchObject({ ok: false, code: 'invalid_input', effect: 'none' });
    });

    it('reports a pre-aborted call as cancelled with no effect', async () => {
      if (okInput === undefined) return;
      const controller = new AbortController();
      controller.abort();
      const result = await executeDefinition(def, makeCtx(), okInput, {
        signal: controller.signal,
      });
      expect(result).toMatchObject({ ok: false, code: 'cancelled', effect: 'none' });
    });

    it('always returns an envelope object with a callId', async () => {
      const result = await executeDefinition(def, makeCtx(), okInput, { callId: 'id' });
      expect(typeof result).toBe('object');
      expect(result.callId).toBe('id');
      expect(typeof result.ok).toBe('boolean');
    });

    it('never leaks a stack trace into a failure message', async () => {
      const throwing: ToolDefinition<TCtx, TInput, TOutput> = {
        ...def,
        handler: () => {
          throw new Error('BOOM at /Users/someone/secret/path.ts:1:1');
        },
      };
      const result = await executeDefinition(throwing, makeCtx(), okInput);
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain('BOOM');
      expect(JSON.stringify(result)).not.toContain('/Users/');
    });

    it('treats a void handler return as an internal failure', async () => {
      const voidDef = {
        ...def,
        handler: () => undefined as unknown as ReturnType<typeof def.handler>,
      };
      const result = await executeDefinition(voidDef, makeCtx(), okInput);
      expect(result).toMatchObject({ ok: false, code: 'internal' });
    });
  });
}
