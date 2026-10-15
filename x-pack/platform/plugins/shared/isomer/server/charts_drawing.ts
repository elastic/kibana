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

export interface ChartsDrawing {
  runtime: KibanaIsomerRuntime;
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
  const chartsCss = elasticChartsNodeStylesheet('light');
  return {
    runtime,
    render: async (composition, surface) => {
      const started = performance.now();
      let output: string;
      if (surface === 'html') {
        const { html, css } = runtime.surfaces.html.render(composition);
        output = `<style>${chartsCss}\n${css}</style>${html}`;
      } else {
        const snapshot = runtime.surfaces.snapshot!.render(composition, { frame: 'card' });
        output = (await takumi.png({ ...snapshot, css: `${chartsCss}\n${snapshot.css}` })).toString(
          'base64'
        );
      }
      return { output, timings: { renderMs: Math.round(performance.now() - started) } };
    },
  };
};
