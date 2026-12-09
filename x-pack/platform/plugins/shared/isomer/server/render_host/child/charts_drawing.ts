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
import type { DrawHtml } from '../../drawing';
import { createRuntime } from '../../create_runtime';

type Scheme = 'light' | 'dark';

const chartsDist = () => join(dirname(require.resolve('@elastic/charts/package.json')), 'dist');

const stylesheets = new Map<Scheme, string>();

/** The CSS a page of server-drawn charts needs once, for its scheme. */
const chartsStylesheet = (scheme: Scheme): string => {
  let sheet = stylesheets.get(scheme);
  if (sheet === undefined) {
    const theme = readFileSync(join(chartsDist(), `theme_only_${scheme}.css`), 'utf8');
    sheet = `${theme}\n${ELASTIC_CHARTS_HOST_RULES}\n${elasticChartsStylesheet()}`;
    stylesheets.set(scheme, sheet);
  }
  return sheet;
};

/** Draws the plugin's packs with charts drawn by Elastic Charts' headless renderer. Only the render process loads this. */
export const createDrawHtml = (): DrawHtml => {
  const { surfaces } = createRuntime({ sceneRenderers: [createElasticChartsNodeRenderer()] });
  return async (composition, { theme } = {}) => {
    const scheme: Scheme = theme === 'dark' ? 'dark' : 'light';
    const { html, css } = surfaces.html.render(composition, { theme: scheme, css: 'separate' });
    return `<style>${chartsStylesheet(scheme)}\n${css}</style>${html}`;
  };
};
