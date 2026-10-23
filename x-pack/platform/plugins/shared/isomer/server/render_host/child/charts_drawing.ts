/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Composition } from '@elastic/isomer-sdk';
import { createTakumiImageBackend } from '@elastic/isomer-image-takumi';
import { createChartsPack } from '@elastic/isomer-primitives-charts';
import { createKibanaIsomerRuntime, type KibanaIsomerRuntime } from '@kbn/isomer';
import {
  createElasticChartsNodeRenderer,
  elasticChartsNodeStylesheet,
} from '@kbn/isomer-charts-elastic-node';
import { componentsPack } from '@kbn/isomer-components';
import { defineMapsPack, type MapGeometry } from '@kbn/isomer-primitives-maps';
import { vegaPack } from '@kbn/isomer-primitives-vega';
import { borealisLight, kibanaCardFrame } from '@kbn/isomer-theme';
import { fromRoot } from '@kbn/repo-info';
import type { DrawOptions, Drawer } from '../../drawing';
import { createMemoryProbe, type MemoryProbe } from '../../memory_probe';

const FONTS = fromRoot('src/core/packages/apps/server-internal/assets/fonts');

/** The faces Elastic Charts' Borealis theme names, from Kibana's own assets. */
const FACES = [
  'inter/Inter-Regular.woff2',
  'inter/Inter-Medium.woff2',
  'inter/Inter-SemiBold.woff2',
  'inter/Inter-Bold.woff2',
  'elastic_ui_numeric/ElasticUINumeric-Variable.woff2',
] as const;

/** The card, telling its body the width it lays out in, so a `grid` fills a page of any width. */
const DASHBOARD_FRAME = 'dashboard';
const dashboardFrame = {
  ...kibanaCardFrame,
  contentWidth: (width: number) => Math.max(0, width - 2 * parseFloat(borealisLight.size.l)),
};

export interface ChartsDrawing extends Drawer {
  /** The drawing runtime: the plugin's packs, with charts drawn by Elastic Charts. */
  runtime: KibanaIsomerRuntime;
  /** Stops takumi's PDF thread, if a PDF started one. */
  close(): Promise<void>;
}

/**
 * Draws the charts pack with Elastic Charts' headless renderer, and the snapshot surface to PNG and PDF with
 * takumi. Only the render process loads this. `geometry` is the maps pack's boundary files, read at each draw.
 */
export const createChartsDrawing = ({
  geometry = {},
  cacheChars,
}: {
  geometry?: MapGeometry;
  /** The chart markup kept between draws, in characters; `0` keeps none. */
  cacheChars?: number;
} = {}): ChartsDrawing => {
  const runtime = createKibanaIsomerRuntime({
    packs: [
      componentsPack,
      vegaPack,
      createChartsPack({
        sceneRenderers: [
          createElasticChartsNodeRenderer(cacheChars === undefined ? {} : { cacheChars }),
        ],
      }),
      defineMapsPack({ geometry }),
    ],
    frames: { card: kibanaCardFrame, [DASHBOARD_FRAME]: dashboardFrame },
    defaultFrame: 'card',
  });
  const takumi = createTakumiImageBackend({
    fonts: FACES.map((file) => readFileSync(join(FONTS, file))),
  });
  const snapshot = (composition: Composition, { theme = 'light', ...page }: DrawOptions) => {
    const { css, ...drawn } = runtime.surfaces.snapshot.render(composition, { ...page, theme });
    return { ...drawn, css: `${elasticChartsNodeStylesheet(theme)}\n${css}` };
  };
  const probed = async <Output extends string | Buffer>(
    label: string,
    composition: Composition,
    draw: (probe: MemoryProbe) => Output | Promise<Output>
  ): Promise<Output> => {
    const probe = createMemoryProbe(label);
    if (probe.enabled) {
      probe.stage('start', { compositionBytes: JSON.stringify(composition).length });
    }
    try {
      const output = await draw(probe);
      probe.stage('raster', { outputBytes: output.length });
      return output;
    } finally {
      probe.done();
    }
  };
  const markup = <Page extends { html: string; css: string }>(probe: MemoryProbe, page: Page) => {
    probe.stage('markup', { htmlBytes: page.html.length, cssBytes: page.css.length });
    return page;
  };
  return {
    runtime,
    drawHtml: (composition, { theme = 'light' } = {}) =>
      probed('html', composition, () => {
        const { html, css } = runtime.surfaces.html.render(composition, { theme, css: 'separate' });
        return `<style>${elasticChartsNodeStylesheet(theme)}\n${css}</style>${html}`;
      }),
    drawPng: (composition, { scale, ...options } = {}) =>
      probed('png', composition, (probe) =>
        takumi.png(markup(probe, snapshot(composition, options)), scale ? { scale } : {})
      ),
    drawPdf: (composition, { metadata, ...options } = {}) =>
      probed('pdf', composition, (probe) => {
        const { html, ...page } = markup(probe, snapshot(composition, options));
        return takumi.pdf(
          { ...page, pages: [{ html }] },
          { uncoveredText: 'placeholder', ...(metadata ? { metadata } : {}) }
        );
      }),
    close: () => takumi.close(),
  };
};
