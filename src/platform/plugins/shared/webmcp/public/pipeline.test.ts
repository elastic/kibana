/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { executeDefinition } from './pipeline';
import type { ToolLifecycleEvent } from './types';
import { makeSampleCtx, sampleTool } from './test_utils/sample_tool';

describe('executeDefinition', () => {
  it('returns a success envelope with validated data and a callId', async () => {
    const ctx = makeSampleCtx();
    const result = await executeDefinition(sampleTool(), ctx, { id: 'a' }, { callId: 'c1' });
    expect(result).toEqual({ ok: true, callId: 'c1', data: { seen: 'a' } });
    expect(ctx.calls).toEqual([{ id: 'a' }]);
  });

  it('rejects unknown keys without calling the handler and never echoes input', async () => {
    const ctx = makeSampleCtx();
    const result = await executeDefinition(sampleTool(), ctx, { id: 'a', secret: 'hunter2' });
    expect(result).toMatchObject({ ok: false, code: 'invalid_input', effect: 'none' });
    expect(JSON.stringify(result)).not.toContain('hunter2');
    expect(ctx.calls).toHaveLength(0);
  });

  it('rejects oversize input before validation', async () => {
    const ctx = makeSampleCtx();
    const result = await executeDefinition(sampleTool({ maxInputBytes: 32 }), ctx, {
      id: 'x'.repeat(64),
    });
    expect(result).toMatchObject({ ok: false, code: 'invalid_input', effect: 'none' });
    expect(ctx.calls).toHaveLength(0);
  });

  it('reports availability and authorization as unavailable / denied', async () => {
    expect(
      await executeDefinition(sampleTool(), makeSampleCtx({ available: false }), { id: 'a' })
    ).toMatchObject({ ok: false, code: 'unavailable', message: 'sample off', effect: 'none' });
    expect(
      await executeDefinition(sampleTool(), makeSampleCtx({ allowed: false }), { id: 'a' })
    ).toMatchObject({ ok: false, code: 'denied', message: 'sample denied', effect: 'none' });
  });

  it('reports a pre-aborted signal as cancelled with no effect', async () => {
    const controller = new AbortController();
    controller.abort();
    const ctx = makeSampleCtx();
    const result = await executeDefinition(
      sampleTool(),
      ctx,
      { id: 'a' },
      { signal: controller.signal }
    );
    expect(result).toMatchObject({ ok: false, code: 'cancelled', effect: 'none' });
    expect(ctx.calls).toHaveLength(0);
  });

  it('reports cancellation after markApplied as effect unknown', async () => {
    const controller = new AbortController();
    const ctx = makeSampleCtx({ delayMs: 1000 });
    const pending = executeDefinition(
      sampleTool(),
      ctx,
      { id: 'a' },
      { signal: controller.signal }
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, code: 'cancelled', effect: 'unknown' });
  });

  it('enforces the deadline and reports effect unknown once applied', async () => {
    const ctx = makeSampleCtx({ delayMs: 1000 });
    const result = await executeDefinition(sampleTool({ deadlineMs: 20 }), ctx, { id: 'a' });
    expect(result).toMatchObject({ ok: false, code: 'deadline_exceeded', effect: 'unknown' });
  });

  it('converts a thrown error into an authored internal failure with no stack', async () => {
    const def = {
      ...sampleTool(),
      handler: () => {
        throw new Error('BOOM /Users/private/path.ts');
      },
    };
    const result = await executeDefinition(def, makeSampleCtx(), { id: 'a' });
    expect(result).toMatchObject({ ok: false, code: 'internal', effect: 'none' });
    expect(JSON.stringify(result)).not.toContain('BOOM');
  });

  it('treats a void return as an internal failure', async () => {
    const def = { ...sampleTool(), handler: () => undefined as never };
    const result = await executeDefinition(def, makeSampleCtx(), { id: 'a' });
    expect(result).toMatchObject({ ok: false, code: 'internal' });
  });

  it('passes authored handler failures through unchanged', async () => {
    const def = {
      ...sampleTool(),
      handler: () => ({
        ok: false as const,
        code: 'stale_target' as const,
        effect: 'none' as const,
        message: 'Target changed.',
        hint: 'Call sample_read again.',
      }),
    };
    const result = await executeDefinition(def, makeSampleCtx(), { id: 'a' }, { callId: 'c' });
    expect(result).toEqual({
      ok: false,
      callId: 'c',
      code: 'stale_target',
      effect: 'none',
      message: 'Target changed.',
      hint: 'Call sample_read again.',
    });
  });

  it('fails when output leaves the declared schema, as applied', async () => {
    const def = {
      ...sampleTool(),
      handler: () => ({ ok: true as const, data: { seen: 1 } as never }),
    };
    const result = await executeDefinition(def, makeSampleCtx(), { id: 'a' });
    expect(result).toMatchObject({ ok: false, code: 'internal', effect: 'applied' });
  });

  it('enforces the output budget on the whole envelope', async () => {
    const result = await executeDefinition(sampleTool({ maxOutputBytes: 48 }), makeSampleCtx(), {
      id: 'a',
      echo: 'y'.repeat(100),
    });
    expect(result).toMatchObject({ ok: false, code: 'output_too_large', effect: 'applied' });
    expect(JSON.stringify(result)).not.toContain('yyyy');
  });

  it('emits privacy-safe lifecycle events', async () => {
    const events: ToolLifecycleEvent[] = [];
    await executeDefinition(
      sampleTool(),
      makeSampleCtx(),
      { id: 'private-id' },
      { callId: 'c', onEvent: (event) => events.push(event), now: () => 0 }
    );
    expect(events).toEqual([
      { type: 'call_start', tool: 'sample_read', callId: 'c' },
      { type: 'call_end', tool: 'sample_read', callId: 'c', ok: true, durationMs: 0 },
    ]);
    expect(JSON.stringify(events)).not.toContain('private-id');
  });
});
