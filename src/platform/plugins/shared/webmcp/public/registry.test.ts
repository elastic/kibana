/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import { createFakeAdapter } from './adapter/adapter';
import { createRegistry } from './registry';
import { makeSampleCtx, sampleTool } from './test_utils/sample_tool';

const live = () => new AbortController().signal;

describe('createRegistry', () => {
  it('registers a tool and routes browser execution through the pipeline', async () => {
    const adapter = createFakeAdapter();
    const registry = createRegistry({ adapter });
    const ctx = makeSampleCtx();
    const handle = await registry.register(sampleTool(), ctx, live());

    expect(handle).toMatchObject({ name: 'sample_read', status: 'registered' });
    expect(handle.error).toBeUndefined();
    expect(adapter.live()[0]).toMatchObject({
      name: 'sample_read',
      annotations: {
        readOnlyHint: true,
        consequentialHint: false,
        untrustedContentHint: false,
        debugging: true,
      },
      inputSchema: { type: 'object', additionalProperties: false },
    });

    const result = await adapter.execute('sample_read', { id: 'z' });
    expect(result).toMatchObject({ ok: true, data: { seen: 'z' } });
    expect(ctx.calls).toEqual([{ id: 'z' }]);
  });

  it('is removed by the caller signal or by dispose(), idempotently', async () => {
    const adapter = createFakeAdapter();
    const registry = createRegistry({ adapter });
    const caller = new AbortController();
    const handle = await registry.register(sampleTool(), makeSampleCtx(), caller.signal);
    expect(registry.snapshot().liveNames).toEqual(['sample_read']);

    caller.abort();
    expect(handle.status).toBe('disposed');
    expect(adapter.live()).toEqual([]);
    expect(registry.snapshot().liveNames).toEqual([]);

    handle.dispose();
    expect(handle.status).toBe('disposed');

    const second = await registry.register(sampleTool(), makeSampleCtx(), live());
    second.dispose();
    expect(second.status).toBe('disposed');
    expect(adapter.live()).toEqual([]);
  });

  it('disposing an older registration cannot remove a newer one of the same name', async () => {
    const adapter = createFakeAdapter();
    const registry = createRegistry({ adapter });
    const first = new AbortController();
    const gen1 = await registry.register(sampleTool(), makeSampleCtx(), first.signal);
    gen1.dispose();

    const gen2 = await registry.register(sampleTool(), makeSampleCtx(), live());
    expect(gen2.status).toBe('registered');

    first.abort();
    gen1.dispose();
    expect(gen2.status).toBe('registered');
    expect(adapter.live().map((t) => t.name)).toEqual(['sample_read']);
    expect(registry.snapshot().liveNames).toEqual(['sample_read']);
  });

  it('reports a browser rejection as failed with an authored message', async () => {
    const adapter = createFakeAdapter({ rejectNames: ['sample_read'] });
    const registry = createRegistry({ adapter });
    const handle = await registry.register(sampleTool(), makeSampleCtx(), live());
    expect(handle.status).toBe('failed');
    expect(handle.error).toContain('sample_read');
    expect(registry.snapshot().liveNames).toEqual([]);
  });

  it('handles disposal before an asynchronous registration resolves', async () => {
    const adapter = createFakeAdapter({ async: true });
    const registry = createRegistry({ adapter });
    const caller = new AbortController();
    const pending = registry.register(sampleTool(), makeSampleCtx(), caller.signal);
    caller.abort();
    const handle = await pending;
    expect(handle.status).toBe('disposed');
    expect(adapter.live()).toEqual([]);
  });

  it('refuses a pre-aborted signal without touching the browser', async () => {
    const adapter = createFakeAdapter();
    const registry = createRegistry({ adapter });
    const caller = new AbortController();
    caller.abort();
    const handle = await registry.register(sampleTool(), makeSampleCtx(), caller.signal);
    expect(handle.status).toBe('disposed');
    expect(adapter.attempts()).toEqual([]);
  });

  it('refuses a name that is already registered and live', async () => {
    const adapter = createFakeAdapter();
    const registry = createRegistry({ adapter });
    await registry.register(sampleTool(), makeSampleCtx(), live());
    const clash = await registry.register(sampleTool(), makeSampleCtx(), live());
    expect(clash).toMatchObject({ status: 'failed', error: expect.stringContaining('live') });
    expect(adapter.live().map((t) => t.name)).toEqual(['sample_read']);
  });

  it('fails on an unrepresentable schema before any browser call', async () => {
    const adapter = createFakeAdapter();
    const registry = createRegistry({ adapter });
    const loose = { ...sampleTool(), input: z.object({ id: z.string() }) };
    const handle = await registry.register(loose, makeSampleCtx(), live());
    expect(handle.status).toBe('failed');
    expect(handle.error).toContain('strict');
    expect(adapter.attempts()).toEqual([]);
  });

  it('snapshot lists every registration in order with its current status', async () => {
    const adapter = createFakeAdapter();
    const registry = createRegistry({ adapter });
    const a = await registry.register(sampleTool(), makeSampleCtx(), live());
    a.dispose();
    await registry.register(sampleTool(), makeSampleCtx(), live());
    expect(registry.snapshot()).toEqual({
      registrations: [
        { name: 'sample_read', status: 'disposed' },
        { name: 'sample_read', status: 'registered' },
      ],
      liveNames: ['sample_read'],
    });
  });
});
