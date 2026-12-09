/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Composition } from '@elastic/isomer-sdk';
import { readFileSync } from 'node:fs';
import { gridExamples } from '@elastic/isomer-primitives-charts';
import { mapExamples, type MapGeometry } from '@kbn/isomer-primitives-maps';
import { fromRoot } from '@kbn/repo-info';
import { createRenderHost, type RenderHost } from './client';

const composition: Composition = { type: 'view', body: [gridExamples[0].node] };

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

  it('draws a PNG, a PDF and html in a child process', async () => {
    host = createRenderHost();
    expect(host.pid).toBeUndefined();
    const [png, pdf, html] = await Promise.all([
      host.drawPng(composition, { width: 800, scale: 2 }),
      host.drawPdf(composition, { metadata: { title: 'Web traffic' } }),
      host.drawHtml(composition),
    ]);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(png.readUInt32BE(16)).toBe(1600);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(html).toContain('class="echChart"');
    expect(host.pid).not.toBe(process.pid);
    expect(host.memory?.peakRss).toBeGreaterThan(0);
  });

  it('forks ahead of the first draw, and keeps the process while idle', async () => {
    host = createRenderHost({ keepAlive: true, idleMs: 100 });
    host.start();
    const { pid } = host;
    expect(pid).toBeDefined();
    await host.drawHtml(composition);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(host.pid).toBe(pid);
  });

  it('rejects the draw its process dies in, then draws in a new process', async () => {
    host = createRenderHost();
    await host.drawHtml(composition);
    const killed = host.pid!;
    const drawing = host.drawPng(composition);
    process.kill(killed, 'SIGKILL');
    await expect(drawing).rejects.toThrow('the render process exited while drawing (SIGKILL)');
    await expect(host.drawPng(composition)).resolves.toBeInstanceOf(Buffer);
    expect(host.pid).not.toBe(killed);
  });

  it('rejects a draw that takes too long, and kills its process', async () => {
    host = createRenderHost({ jobTimeoutMs: 1 });
    host.start();
    const slow = host.pid!;
    await expect(host.drawPng(composition)).rejects.toThrow('the render process took over 1 ms');
    await exited(slow);
    expect(host.pid).toBeUndefined();
  });

  it('sends its process a boundary file set after the process started', async () => {
    const geometry: MapGeometry = {};
    host = createRenderHost({ geometry });
    const regions = {
      type: 'view',
      body: mapExamples.filter(({ regionSet }) => regionSet),
    } as Composition;
    const before = await host.drawHtml(regions);
    geometry.world_countries = JSON.parse(
      readFileSync(
        fromRoot(
          'x-pack/platform/plugins/shared/maps/test/scout/ui/fixtures/files/world_countries_v7.geo.json'
        ),
        'utf8'
      )
    );
    const after = await host.drawHtml(regions);
    expect(after.length).toBeGreaterThan(before.length * 2);
  });

  it('exits when idle', async () => {
    host = createRenderHost({ idleMs: 200 });
    await host.drawHtml(composition);
    await exited(host.pid!);
    expect(host.pid).toBeUndefined();
  });

  it('rejects a composition it cannot draw, keeps drawing, and rejects after close', async () => {
    host = createRenderHost();
    await expect(
      host.drawPng({ type: 'view', body: [{ type: 'nope' }] } as unknown as Composition)
    ).rejects.toThrow();
    await expect(host.drawPng(composition)).resolves.toBeInstanceOf(Buffer);
    await host.close();
    await expect(host.drawPng(composition)).rejects.toThrow(/closed/);
  });
});
