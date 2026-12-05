/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Composition } from '@elastic/isomer-sdk';
import { xyChartExamples } from '@elastic/isomer-primitives-charts';
import { createRenderHost, type RenderHost } from './client';

const composition: Composition = { type: 'view', body: [xyChartExamples[0].node] };

const exited = (pid: number) =>
  new Promise<void>((resolve) => {
    const poll = setInterval(() => {
      try {
        process.kill(pid, 0);
      } catch {
        clearInterval(poll);
        resolve();
      }
    }, 50);
  });

describe('createRenderHost', () => {
  jest.setTimeout(120_000);
  let host: RenderHost;

  afterEach(() => host?.close());

  it('draws charts with Elastic Charts in a child process', async () => {
    host = createRenderHost();
    expect(host.pid).toBeUndefined();
    const html = await host.drawHtml(composition);
    expect(html).toContain('class="echChart"');
    expect(html).toContain('.echChart');
    expect(host.pid).not.toBe(process.pid);
  });

  it('rejects the draw its process dies in, then draws in a new process', async () => {
    host = createRenderHost();
    await host.drawHtml(composition);
    const killed = host.pid!;
    const drawing = host.drawHtml(composition);
    process.kill(killed, 'SIGKILL');
    await expect(drawing).rejects.toThrow('the render process exited while drawing (SIGKILL)');
    await expect(host.drawHtml(composition)).resolves.toContain('echChart');
    expect(host.pid).not.toBe(killed);
  });

  it('rejects a draw that takes too long, and kills its process', async () => {
    host = createRenderHost({ timeoutMs: 1 });
    await expect(host.drawHtml(composition)).rejects.toThrow('the render process took over 1 ms');
    expect(host.pid).toBeUndefined();
  });

  it('rejects a composition it cannot draw, then keeps drawing', async () => {
    host = createRenderHost();
    await expect(
      host.drawHtml({ type: 'view', body: [{ type: 'nope' }] } as unknown as Composition)
    ).rejects.toThrow();
    await expect(host.drawHtml(composition)).resolves.toContain('echChart');
  });

  it('exits when idle', async () => {
    host = createRenderHost({ idleMs: 200 });
    await host.drawHtml(composition);
    await exited(host.pid!);
    expect(host.pid).toBeUndefined();
  });

  it('rejects a draw after close', async () => {
    host = createRenderHost();
    await host.close();
    await expect(host.drawHtml(composition)).rejects.toThrow('the render host is closed');
  });
});
