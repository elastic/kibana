/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { LensConfigBuilder } from './config_builder';

describe('LensConfigBuilder.getVisualizationType', () => {
  const builder = new LensConfigBuilder();

  it.each([
    ['metric', 'lnsMetric'],
    ['legacy_metric', 'lnsLegacyMetric'],
    ['xy', 'lnsXY'],
    ['gauge', 'lnsGauge'],
    ['heatmap', 'lnsHeatmap'],
    ['tag_cloud', 'lnsTagcloud'],
    ['region_map', 'lnsChoropleth'],
    ['data_table', 'lnsDatatable'],
    ['pie', 'lnsPie'],
    ['donut', 'lnsPie'],
    ['treemap', 'lnsPie'],
    ['mosaic', 'lnsPie'],
    ['waffle', 'lnsPie'],
  ])('maps the API type %s to %s', (apiType, visualizationType) => {
    expect(builder.getVisualizationType(apiType)).toBe(visualizationType);
  });

  it('keeps a Lens visualization type', () => {
    expect(builder.getVisualizationType('lnsXY')).toBe('lnsXY');
  });

  it('keeps an unknown type', () => {
    expect(builder.getVisualizationType('unknown')).toBe('unknown');
  });

  it.each([undefined, null, ''])('returns undefined for %p', (chartType) => {
    expect(builder.getVisualizationType(chartType)).toBeUndefined();
  });
});
