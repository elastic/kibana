/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { elasticChartsStylesheet } from '@elastic/isomer-charts-elastic';
import { ELASTIC_CHARTS_HOST_RULES } from '@elastic/isomer-charts-elastic/node';

const chartsDist = () => join(dirname(require.resolve('@elastic/charts/package.json')), 'dist');

const sheets = new Map<'light' | 'dark', string>();

/** The CSS a page of server-drawn charts needs once, for the charts' scheme. */
export const chartsStylesheet = (scheme: 'light' | 'dark'): string => {
  let sheet = sheets.get(scheme);
  if (sheet === undefined) {
    const theme = readFileSync(join(chartsDist(), `theme_only_${scheme}.css`), 'utf8');
    sheet = `${theme}\n${ELASTIC_CHARTS_HOST_RULES}\n${elasticChartsStylesheet()}`;
    sheets.set(scheme, sheet);
  }
  return sheet;
};
