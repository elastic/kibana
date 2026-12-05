/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Composition } from '@elastic/isomer-sdk';
import { xyChartExamples } from '@elastic/isomer-primitives-charts';
import { createRenderHost, type RenderHost, type RenderHostOptions } from './client';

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
  const hosts: RenderHost[] = [];
  const open = (options?: RenderHostOptions) => {
    const host = createRenderHost(options);
    hosts.push(host);
    return host;
  };
  const shared = open();

  afterAll(() => Promise.all(hosts.map((host) => host.close())));

  it('draws charts with Elastic Charts in a child process', async () => {
    expect(shared.pid).toBeUndefined();
    const html = await shared.drawHtml(composition);
    expect(html).toContain('class="echChart"');
    expect(html).toContain('.echChart');
    expect(shared.pid).not.toBe(process.pid);
  });

  it('draws with the dark scheme, and with the light one for any other', async () => {
    const dark = await shared.drawHtml(composition, { theme: 'dark' });
    const light = await shared.drawHtml(composition, { theme: 'nope' as 'light' });
    expect(dark).not.toBe(light);
    expect(light).toBe(await shared.drawHtml(composition, { theme: 'light' }));
  });

  it('keeps its process when it cannot draw one composition', async () => {
    const { pid } = shared;
    expect(pid).toBeDefined();
    await expect(
      shared.drawHtml({ type: 'view', body: [{ type: 'nope' }] } as unknown as Composition)
    ).rejects.toThrow();
    expect(shared.pid).toBe(pid);
    await expect(shared.drawHtml(composition)).resolves.toContain('echChart');
  });

  it('rejects the draw its process dies in, then draws in a new process', async () => {
    const killed = shared.pid!;
    const drawing = shared.drawHtml(composition);
    process.kill(killed, 'SIGKILL');
    await expect(drawing).rejects.toThrow('the render process exited (SIGKILL)');
    await expect(shared.drawHtml(composition)).resolves.toContain('echChart');
    expect(shared.pid).not.toBe(killed);
  });

  it('rejects a draw that takes too long, and kills its process', async () => {
    const host = open({ timeoutMs: 1 });
    await expect(host.drawHtml(composition)).rejects.toThrow('the render process took over 1 ms');
    expect(host.pid).toBeUndefined();
  });

  it('rejects a draw past `maxPending`, and runs the rest', async () => {
    const host = open({ maxPending: 2 });
    const drawings = [host.drawHtml(composition), host.drawHtml(composition)];
    await expect(host.drawHtml(composition)).rejects.toThrow('the render host is busy');
    await expect(Promise.all(drawings)).resolves.toHaveLength(2);
    await expect(host.drawHtml(composition)).resolves.toContain('echChart');
  });

  it('exits when idle', async () => {
    const host = open({ idleMs: 200 });
    await host.drawHtml(composition);
    await exited(host.pid!);
    expect(host.pid).toBeUndefined();
  });

  it('rejects a draw after close', async () => {
    const host = open();
    await host.close();
    await expect(host.drawHtml(composition)).rejects.toThrow('the render host is closed');
  });
});
