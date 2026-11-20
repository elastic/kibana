/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { elasticChartsStylesheet } from '@elastic/isomer-charts-elastic';

/**
 * What `renderChart`'s docs ask a page without EUI's global styles to add after Elastic Charts' stylesheet: the
 * theme's font, border-box sizing, no list margins and 12px legend text, inside each chart alone.
 */
const HOST_RULES = `.echChart{font:400 14px/1.1428571429 Inter,BlinkMacSystemFont,Helvetica,Arial,sans-serif}
:where(.echChart) *,:where(.echChart) *::before,:where(.echChart) *::after{box-sizing:border-box}
:where(.echChart) :is(ul,li,h2,p,figure){margin:0;padding:0;list-style:none}
.echChart :is(.echLegendItem__label,.echLegendItem__legendValue,.echLegendTable__cell,.echLegend__legendValue,.echReactiveChart_noResults){font-size:12px}`;

const chartsDist = () => join(dirname(require.resolve('@elastic/charts/package.json')), 'dist');

const sheets = new Map<'light' | 'dark', string>();

/** The CSS a page of charts drawn by `createElasticChartsNodeRenderer` needs once, for the charts' scheme. */
export const elasticChartsNodeStylesheet = (scheme: 'light' | 'dark'): string => {
  let sheet = sheets.get(scheme);
  if (sheet === undefined) {
    const theme = readFileSync(join(chartsDist(), `theme_only_${scheme}.css`), 'utf8');
    sheet = `${theme}\n${HOST_RULES}\n${elasticChartsStylesheet()}`;
    sheets.set(scheme, sheet);
  }
  return sheet;
};
