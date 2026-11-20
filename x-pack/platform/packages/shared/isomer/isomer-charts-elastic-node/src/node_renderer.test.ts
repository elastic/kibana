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
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { PrimitiveNode } from '@elastic/isomer-sdk';

import { createElasticChartsNodeRenderer } from './node_renderer';
import { elasticChartsNodeStylesheet } from './stylesheet';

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

describe('elasticChartsNodeStylesheet', () => {
  it("holds Elastic Charts' theme for the scheme and the host rules", () => {
    expect(elasticChartsNodeStylesheet('light')).toContain('.echLegend');
    expect(elasticChartsNodeStylesheet('light')).toContain('box-sizing:border-box');
    expect(elasticChartsNodeStylesheet('dark')).not.toBe(elasticChartsNodeStylesheet('light'));
  });
});
