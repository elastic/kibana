/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CHART_FAILURE_TEXT,
  chartsFrame,
  createChartsPack,
} from '@elastic/isomer-primitives-charts';
import {
  gaugeExamples,
  heatmapExamples,
  metricExamples,
  partitionChartExamples,
  tagCloudExamples,
  xyChartExamples,
} from '@elastic/isomer-primitives-charts/schema';
import { renderChart } from '@elastic/charts/headless';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { PrimitiveNode } from '@elastic/isomer-sdk';

import { createElasticChartsNodeRenderer } from './node_renderer';
import { elasticChartsNodeStylesheet } from './stylesheet';

jest.mock('@elastic/charts/headless', () => {
  const actual = jest.requireActual('@elastic/charts/headless');
  return { ...actual, renderChart: jest.fn(actual.renderChart) };
});

const failures: unknown[] = [];
const runtime = createIsomerRuntime({
  packs: [
    createChartsPack({
      sceneRenderers: [createElasticChartsNodeRenderer()],
      onFailure: (error) => failures.push(error),
    }),
  ],
  frames: { charts: chartsFrame },
});

const draw = (node: PrimitiveNode, theme: 'light' | 'dark' = 'light') =>
  runtime.surfaces.snapshot!.render({ type: 'view', body: [node] }, { frame: 'charts', theme })
    .html;

const nodesOf = (examples: ReadonlyArray<{ node: PrimitiveNode } | PrimitiveNode>) =>
  examples.map((example) => ('node' in example ? example.node : example));

describe('createElasticChartsNodeRenderer', () => {
  beforeEach(() => {
    failures.length = 0;
  });

  it.each([
    ['metric', metricExamples],
    ['xyChart', xyChartExamples],
    ['partitionChart', partitionChartExamples],
    ['heatmap', heatmapExamples],
    ['gauge', gaugeExamples],
  ] as const)('draws every %s example as Elastic Charts markup, in both schemes', (_, examples) => {
    for (const node of nodesOf(examples)) {
      for (const theme of ['light', 'dark'] as const) {
        const html = draw(node, theme);
        expect(html).not.toContain(CHART_FAILURE_TEXT);
        expect(html).toMatch(/class="echChart|role="img"/);
      }
    }
    expect(failures).toEqual([]);
  });

  it('draws an xy chart as an inline SVG', () => {
    const [node] = nodesOf(xyChartExamples);
    expect(draw(node)).toMatch(/<div class="echChart[^"]*"[^>]*>.*<svg/s);
  });

  it('names each chart by its node id, so charts on one page keep their own SVG ids', () => {
    const [node] = nodesOf(xyChartExamples);
    expect(draw({ ...node, id: 'requests' })).toContain('ech-requests');
  });

  it('leaves tag clouds to the pack, since renderChart cannot draw them', () => {
    const [node] = nodesOf(tagCloudExamples);
    expect(draw(node)).not.toContain('echChart');
    expect(failures).toEqual([]);
  });
});

describe('the drawing cache', () => {
  const drawer = (cacheChars?: number) => {
    const { surfaces } = createIsomerRuntime({
      packs: [
        createChartsPack({
          sceneRenderers: [
            createElasticChartsNodeRenderer(cacheChars === undefined ? {} : { cacheChars }),
          ],
        }),
      ],
      frames: { charts: chartsFrame },
    });
    return (node: PrimitiveNode) =>
      surfaces.snapshot!.render({ type: 'view', body: [node] }, { frame: 'charts' }).html;
  };
  const [first, second] = nodesOf(xyChartExamples);

  beforeEach(() => jest.mocked(renderChart).mockClear());

  it('draws a Scene once, and again when the Scene or its node id changes', () => {
    const drawn = drawer();
    expect(drawn(first)).toBe(drawn(first));
    expect(renderChart).toHaveBeenCalledTimes(1);
    drawn({ ...first, id: 'renamed' });
    drawn(second);
    expect(renderChart).toHaveBeenCalledTimes(3);
  });

  it('forgets the Scene drawn longest ago once over its budget', () => {
    const all = drawer();
    all(first);
    all(second);
    const sizes = jest.mocked(renderChart).mock.results.map(({ value }) => value.length);
    jest.mocked(renderChart).mockClear();
    // Room for either chart, not both.
    const drawn = drawer(Math.max(...sizes));
    drawn(first);
    drawn(second);
    drawn(second);
    expect(renderChart).toHaveBeenCalledTimes(2);
    drawn(first);
    expect(renderChart).toHaveBeenCalledTimes(3);
  });

  it('keeps nothing with a budget of 0', () => {
    const drawn = drawer(0);
    drawn(first);
    drawn(first);
    expect(renderChart).toHaveBeenCalledTimes(2);
  });
});

describe('elasticChartsNodeStylesheet', () => {
  it("holds Elastic Charts' theme for the scheme and the host rules", () => {
    expect(elasticChartsNodeStylesheet('light')).toContain('.echLegend');
    expect(elasticChartsNodeStylesheet('light')).toContain('box-sizing:border-box');
    expect(elasticChartsNodeStylesheet('dark')).not.toBe(elasticChartsNodeStylesheet('light'));
  });
});
