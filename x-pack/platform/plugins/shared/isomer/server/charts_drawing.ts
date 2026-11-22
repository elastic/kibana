/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Composition } from '@elastic/isomer-sdk';
import { createTakumiImageBackend, type TakumiPdfMetadata } from '@elastic/isomer-image-takumi';
import { createChartsPack } from '@elastic/isomer-primitives-charts';
import { createKibanaIsomerRuntime, type KibanaIsomerRuntime } from '@kbn/isomer';
import {
  createElasticChartsNodeRenderer,
  elasticChartsNodeStylesheet,
} from '@kbn/isomer-charts-elastic-node';
import { componentsPack } from '@kbn/isomer-components';
import { defineMapsPack, type MapGeometry } from '@kbn/isomer-primitives-maps';
import { vegaPack } from '@kbn/isomer-primitives-vega';
import { fromRoot } from '@kbn/repo-info';

const FONTS = fromRoot('src/core/packages/apps/server-internal/assets/fonts');

/** The faces Elastic Charts' Borealis theme names, from Kibana's own assets. */
const FACES = [
  'inter/Inter-Regular.woff2',
  'inter/Inter-Medium.woff2',
  'inter/Inter-SemiBold.woff2',
  'inter/Inter-Bold.woff2',
  'elastic_ui_numeric/ElasticUINumeric-Variable.woff2',
] as const;

export interface DrawnRender {
  /** `html` markup, or a base64 PNG of the `snapshot` surface. */
  output: string;
  timings: { renderMs: number };
}

/** The page a composition is drawn on. */
export interface DrawOptions {
  /** The `snapshot` frame; defaults to the runtime's card. */
  frame?: string;
  /** The page width, in CSS pixels; defaults to the frame's. */
  width?: number;
  /** The page height; defaults to the frame's estimate. */
  height?: number;
  theme?: 'light' | 'dark';
}

/** The drawing contract on the `isomer` plugin's start contract. */
export interface IsomerDrawing {
  /** The drawing runtime: the plugin's packs, with charts drawn by Elastic Charts. */
  runtime: KibanaIsomerRuntime;
  /** The `html` surface with its charts drawn, and the stylesheet they need. */
  drawHtml(composition: Composition, options?: Pick<DrawOptions, 'theme'>): Promise<string>;
  /** The `snapshot` surface as a PNG. `scale` 2 gives a 2x raster. */
  drawPng(composition: Composition, options?: DrawOptions & { scale?: number }): Promise<Buffer>;
  /** The `snapshot` surface as a one-page PDF, the page the frame's size, with selectable text. */
  drawPdf(
    composition: Composition,
    options?: DrawOptions & { metadata?: TakumiPdfMetadata }
  ): Promise<Buffer>;
}

export interface ChartsDrawing extends IsomerDrawing {
  /** Stops takumi's PDF thread, if a PDF started one. */
  close(): Promise<void>;
  render(composition: Composition, surface: 'html' | 'snapshot'): Promise<DrawnRender>;
}

/**
 * Draws the charts pack on the server with Elastic Charts' headless renderer, and the snapshot surface to PNG with
 * takumi.
 */
/** `geometry`: boundary files for the maps pack, which ships none. */
export const createChartsDrawing = ({ geometry }: { geometry?: MapGeometry } = {}): ChartsDrawing => {
  const runtime = createKibanaIsomerRuntime({
    packs: [
      componentsPack,
      vegaPack,
      createChartsPack({ sceneRenderers: [createElasticChartsNodeRenderer()] }),
      defineMapsPack(geometry ? { geometry } : {}),
    ],
  });
  const takumi = createTakumiImageBackend({
    fonts: FACES.map((file) => readFileSync(join(FONTS, file))),
  });
  const snapshot = (composition: Composition, { theme = 'light', ...page }: DrawOptions) => {
    const { css, ...drawn } = runtime.surfaces.snapshot.render(composition, { ...page, theme });
    return { ...drawn, css: `${elasticChartsNodeStylesheet(theme)}\n${css}` };
  };
  const drawHtml: ChartsDrawing['drawHtml'] = async (composition, { theme = 'light' } = {}) => {
    const { html, css } = runtime.surfaces.html.render(composition, { theme, css: 'separate' });
    return `<style>${elasticChartsNodeStylesheet(theme)}\n${css}</style>${html}`;
  };
  const drawPng: ChartsDrawing['drawPng'] = (composition, { scale, ...options } = {}) =>
    takumi.png(snapshot(composition, options), scale ? { scale } : {});
  return {
    runtime,
    drawHtml,
    drawPng,
    drawPdf: (composition, { metadata, ...options } = {}) => {
      const { html, ...page } = snapshot(composition, options);
      return takumi.pdf(
        { ...page, pages: [{ html }] },
        { uncoveredText: 'placeholder', ...(metadata ? { metadata } : {}) }
      );
    },
    close: () => takumi.close(),
    render: async (composition, surface) => {
      const started = performance.now();
      const output =
        surface === 'html'
          ? await drawHtml(composition)
          : (await drawPng(composition, { frame: 'card' })).toString('base64');
      return { output, timings: { renderMs: Math.round(performance.now() - started) } };
    },
  };
};
