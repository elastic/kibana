/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { elasticChartsStylesheet } from '@elastic/isomer-charts-elastic';
import {
  ELASTIC_CHARTS_HOST_RULES,
  createElasticChartsNodeRenderer,
} from '@elastic/isomer-charts-elastic/node';
import { createChartsPack } from '@elastic/isomer-primitives-charts';
import { createKibanaIsomerRuntime } from '@kbn/isomer';
import { componentsPack } from '@kbn/isomer-components';
import type { Drawer } from '../../drawing';
import { INPUT_BUDGET } from '../../input_budget';

const chartsDist = () => join(dirname(require.resolve('@elastic/charts/package.json')), 'dist');

const stylesheets = new Map<'light' | 'dark', string>();

/** The CSS a page of server-drawn charts needs once, for its scheme. */
const chartsStylesheet = (scheme: 'light' | 'dark'): string => {
  let sheet = stylesheets.get(scheme);
  if (sheet === undefined) {
    const theme = readFileSync(join(chartsDist(), `theme_only_${scheme}.css`), 'utf8');
    sheet = `${theme}\n${ELASTIC_CHARTS_HOST_RULES}\n${elasticChartsStylesheet()}`;
    stylesheets.set(scheme, sheet);
  }
  return sheet;
};

/** Draws the plugin's packs with charts drawn by Elastic Charts' headless renderer. Only the render process loads this. */
export const createChartsDrawing = (): Drawer => {
  const runtime = createKibanaIsomerRuntime({
    packs: [
      componentsPack,
      createChartsPack({ sceneRenderers: [createElasticChartsNodeRenderer()] }),
    ],
    inputBudget: INPUT_BUDGET,
  });
  return {
    drawHtml: async (composition, { theme = 'light' } = {}) => {
      const { html, css } = runtime.surfaces.html.render(composition, { theme, css: 'separate' });
      return `<style>${chartsStylesheet(theme)}\n${css}</style>${html}`;
    },
  };
};
