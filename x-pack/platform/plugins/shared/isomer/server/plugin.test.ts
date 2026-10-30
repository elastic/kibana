/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fork } from 'node:child_process';
import { coreMock } from '@kbn/core/server/mocks';
import { createKibanaIsomerRuntime } from '@kbn/isomer';
import type { MarkdownNode } from '@kbn/isomer-components';
import { vegaExample, type VegaNode } from '@kbn/isomer-primitives-vega';
import { IsomerPlugin } from './plugin';
import { describeVocabulary } from './vocabulary';

jest.mock('node:child_process', () => {
  const actual = jest.requireActual('node:child_process');
  return { ...actual, fork: jest.fn(actual.fork) };
});

jest.mock('@kbn/isomer', () => {
  const actual = jest.requireActual('@kbn/isomer');
  return { ...actual, createKibanaIsomerRuntime: jest.fn(actual.createKibanaIsomerRuntime) };
});

const createPlugin = ({
  serverDraw = false,
  renderService = { timeoutMs: 60_000 },
}: { serverDraw?: boolean; renderService?: { url?: string; timeoutMs: number } } = {}) => {
  const plugin = new IsomerPlugin(
    coreMock.createPluginInitializerContext({ charts: { serverDraw }, renderService })
  );
  plugin.setup(coreMock.createSetup());
  return plugin;
};

const startPlugin = () => createPlugin().start();

const markdown: MarkdownNode = { type: 'markdown', text: 'There are **3** open alerts.' };
const composition = { type: 'view' as const, body: [markdown] };

const vegaComposition = { type: 'view' as const, body: [vegaExample] };

const fetching: VegaNode = {
  ...vegaExample,
  spec: { ...vegaExample.spec, data: { url: 'https://example.com' } },
};

describe('IsomerPlugin', () => {
  beforeEach(() => {
    jest.mocked(createKibanaIsomerRuntime).mockClear();
  });

  it('builds the runtime on the first getRuntime call and shares it after', async () => {
    const { getRuntime } = startPlugin();
    expect(createKibanaIsomerRuntime).not.toHaveBeenCalled();
    const [first, second] = await Promise.all([getRuntime(), getRuntime()]);
    expect(first).toBe(second);
    expect(await getRuntime()).toBe(first);
    expect(createKibanaIsomerRuntime).toHaveBeenCalledTimes(1);
  });

  it('builds the runtime again after a failed attempt', async () => {
    jest.mocked(createKibanaIsomerRuntime).mockImplementationOnce(() => {
      throw new Error('boom');
    });
    const { getRuntime } = startPlugin();
    await expect(getRuntime()).rejects.toThrow('boom');
    await expect(getRuntime()).resolves.toBeDefined();
    expect(createKibanaIsomerRuntime).toHaveBeenCalledTimes(2);
  });

  it('starts a runtime that validates markdown nodes', async () => {
    const runtime = await startPlugin().getRuntime();
    expect(runtime.validate(composition).errors).toEqual([]);
    const empty: MarkdownNode = { ...markdown, text: '' };
    const { errors } = runtime.validate({ type: 'view', body: [empty] });
    expect(errors.map(({ path }) => path)).toEqual(['body[0].text']);
  });

  it('renders a markdown node on html, text, markdown, and Slack', async () => {
    const { surfaces } = await startPlugin().getRuntime();
    expect(surfaces.html.render(composition).html).toContain('<strong>3</strong>');
    expect(surfaces.text.render(composition)).toContain('There are **3** open alerts.');
    expect(surfaces.markdown.render(composition)).toContain('There are **3** open alerts.');
    expect(JSON.stringify(surfaces.slack.render(composition).blocks)).toContain('open alerts');
  });

  it('starts a runtime that validates vega nodes', async () => {
    const runtime = await startPlugin().getRuntime();
    expect(runtime.validate(vegaComposition).errors).toEqual([]);
    const { errors } = runtime.validate({ type: 'view', body: [fetching] });
    expect(errors.map(({ path }) => path)).toEqual(['body[0].spec.data.url']);
  });

  it('renders a vega node on html, text, markdown, and Slack', async () => {
    const { surfaces } = await startPlugin().getRuntime();
    expect(surfaces.html.render(vegaComposition).html).toContain('<svg');
    expect(surfaces.text.render(vegaComposition)).toContain(vegaExample.caption);
    expect(surfaces.markdown.render(vegaComposition)).toContain('| day | errors |');
    expect(JSON.stringify(surfaces.slack.render(vegaComposition).blocks)).toContain(
      vegaExample.caption
    );
  });

  it('rejects getDrawing while server drawing is off', async () => {
    await expect(startPlugin().getDrawing()).rejects.toThrow('Server drawing is off');
  });

  it('forks no render process while server drawing is off', async () => {
    jest.mocked(fork).mockClear();
    const plugin = createPlugin();
    plugin.start();
    await plugin.stop();
    expect(fork).not.toHaveBeenCalled();
  });

  it('forks the render process as it starts, and draws there', async () => {
    jest.mocked(fork).mockClear();
    const plugin = createPlugin({ serverDraw: true });
    const { getDrawing } = plugin.start();
    expect(fork).toHaveBeenCalledTimes(1);
    const [first, second] = await Promise.all([getDrawing(), getDrawing()]);
    expect(first).toBe(second);
    expect(await first.drawHtml(composition)).toContain('<strong>3</strong>');
    expect(first.runtime.validate(composition).errors).toEqual([]);
    expect(fork).toHaveBeenCalledTimes(1);
    await plugin.stop();
  });

  describe('with a render service', () => {
    const url = 'http://render.test:3000';
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    let fetchSpy: jest.SpiedFunction<typeof fetch>;

    beforeEach(() => {
      jest.mocked(fork).mockClear();
      fetchSpy = jest.spyOn(globalThis, 'fetch');
    });
    afterEach(() => fetchSpy.mockRestore());

    it('draws in the service, naming the vocabulary it composes in, and forks nothing', async () => {
      fetchSpy.mockImplementation(async () => new Response(PNG, { status: 200 }));
      const plugin = createPlugin({ renderService: { url, timeoutMs: 60_000 } });
      const { getDrawing, getRuntime } = plugin.start();
      const drawing = await getDrawing();
      expect([...(await drawing.drawPng(composition, { width: 400 }))]).toEqual([...PNG]);
      expect(drawing.runtime).toBe(await getRuntime());
      const [endpoint, init] = fetchSpy.mock.calls[0];
      expect(endpoint).toBe(`${url}/v1/render-composition`);
      expect(JSON.parse(init?.body as string)).toEqual({
        format: 'png',
        composition,
        options: { width: 400 },
        expects: { vocabulary: describeVocabulary(await getRuntime()).vocabulary },
      });
      await plugin.stop();
      expect(fork).not.toHaveBeenCalled();
    });

    it('draws nothing locally when the service is down, rejects or runs out of time', async () => {
      const plugin = createPlugin({ renderService: { url, timeoutMs: 1_000 } });
      const { drawHtml, drawPng, drawPdf } = await plugin.start().getDrawing();

      fetchSpy.mockRejectedValue(new Error('ECONNREFUSED'));
      await expect(drawPng(composition)).rejects.toThrow('could not reach the render service');
      await expect(drawPdf(composition)).rejects.toThrow('could not reach the render service');
      await expect(drawHtml(composition)).rejects.toThrow('could not reach the render service');

      fetchSpy.mockImplementation(
        async () => new Response('{"error":"the render process exited"}', { status: 500 })
      );
      await expect(drawPng(composition)).rejects.toThrow('render service answered 500');

      fetchSpy.mockImplementation(
        async () =>
          new Response(null, {
            status: 429,
            headers: { 'x-isomer-render-service-rejection': 'saturated' },
          })
      );
      await expect(drawPng(composition)).rejects.toThrow('no render within 1000 ms');

      await plugin.stop();
      expect(fork).not.toHaveBeenCalled();
    });

    it('with server drawing also on, forks only when the service is unavailable', async () => {
      fetchSpy.mockImplementation(async () => new Response(PNG, { status: 200 }));
      const plugin = createPlugin({ serverDraw: true, renderService: { url, timeoutMs: 60_000 } });
      const { drawPng, drawHtml } = await plugin.start().getDrawing();
      expect([...(await drawPng(composition))]).toEqual([...PNG]);
      expect(fork).not.toHaveBeenCalled();

      fetchSpy.mockRejectedValue(new Error('ECONNREFUSED'));
      expect(await drawHtml(composition)).toContain('<strong>3</strong>');
      expect(fork).toHaveBeenCalledTimes(1);
      await plugin.stop();
    });
  });
});
