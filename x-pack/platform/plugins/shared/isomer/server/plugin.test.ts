/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { XyChartNode } from '@elastic/isomer-primitives-charts/schema';
import { MAX_INPUT_VALUES } from '@elastic/isomer-sdk';
import { coreMock } from '@kbn/core/server/mocks';
import { createKibanaIsomerRuntime } from '@kbn/isomer';
import type { MarkdownNode } from '@kbn/isomer-components';
import { IsomerPlugin } from './plugin';

jest.mock('@kbn/isomer', () => {
  const actual = jest.requireActual('@kbn/isomer');
  return { ...actual, createKibanaIsomerRuntime: jest.fn(actual.createKibanaIsomerRuntime) };
});

const startPlugin = (serverDraw = false) => {
  const plugin = new IsomerPlugin(
    coreMock.createPluginInitializerContext({ charts: { serverDraw } })
  );
  plugin.setup();
  return { ...plugin.start(), stop: () => plugin.stop() };
};

const markdown: MarkdownNode = { type: 'markdown', text: 'There are **3** open alerts.' };
const composition = { type: 'view' as const, body: [markdown] };

const errorRate = (rows: XyChartNode['data']['rows']): XyChartNode => ({
  type: 'xyChart',
  title: 'Error rate',
  data: {
    columns: [
      { id: 'time', label: '@timestamp', type: 'date', role: 'dimension' },
      { id: 'errors', label: 'Errors', type: 'number', role: 'metric' },
    ],
    rows,
  },
  layers: [{ kind: 'data', mark: 'line', x: 'time', y: [{ column: 'errors' }] }],
});
const chart = errorRate([
  ['2026-11-03T00:00:00Z', 12],
  ['2026-11-03T01:00:00Z', 87],
]);
const chartComposition = { type: 'view' as const, body: [chart] };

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

  it('starts a runtime that validates chart nodes', async () => {
    const runtime = await startPlugin().getRuntime();
    expect(runtime.validate(chartComposition).errors).toEqual([]);
    const unknownColumn: XyChartNode = {
      ...chart,
      layers: [{ kind: 'data', mark: 'line', x: 'time', y: [{ column: 'nope' }] }],
    };
    const { errors } = runtime.validate({ type: 'view', body: [unknownColumn] });
    expect(errors.map(({ path }) => path)).toEqual(['body[0].layers[0].y[0].column']);
  });

  it('renders a chart as its summary and data on html, text, markdown, and Slack', async () => {
    const { surfaces } = await startPlugin().getRuntime();
    const text = surfaces.text.render(chartComposition);
    expect(text).toContain('Error rate');
    expect(text).toMatch(/Errors\s*\n.*12\n.*87/);
    expect(surfaces.markdown.render(chartComposition)).toMatch(/\| *Errors *\|/);
    expect(surfaces.html.render(chartComposition).html).toContain('Error rate');
    const slack = JSON.stringify(surfaces.slack.render(chartComposition).blocks);
    expect(slack).toContain('Error rate');
    expect(slack).not.toContain('"image"');
  });

  it('rejects getDrawing while server drawing is off', async () => {
    await expect(startPlugin().getDrawing()).rejects.toThrow('Server drawing is off');
  });

  it('draws charts with Elastic Charts in the render process when server drawing is on', async () => {
    const { getDrawing, stop } = startPlugin(true);
    try {
      const { runtime, drawHtml } = await getDrawing();
      expect(runtime.validate(chartComposition).errors).toEqual([]);
      expect(await drawHtml(chartComposition)).toContain('class="echChart"');
    } finally {
      await stop();
    }
  }, 120_000);

  it("keeps the SDK's input budget, not the charts pack's", async () => {
    const runtime = await startPlugin().getRuntime();
    const rows = Array.from({ length: MAX_INPUT_VALUES / 2 }, (_, index) => [
      new Date(Date.UTC(2026, 10, 3) + index * 60_000).toISOString(),
      index,
    ]);
    const { errors } = runtime.validate({ type: 'view', body: [errorRate(rows)] });
    expect(errors.map(({ code }) => code)).toEqual(['INPUT_OVER_BUDGET']);
  });
});
