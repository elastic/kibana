/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { VEGA_EMBEDDABLE_TYPE } from '@kbn/vega-constants';
import { panelToVisualizationData } from './to_visualization';

describe('panelToVisualizationData', () => {
  it('stores a by-value Vega panel spec as text', () => {
    const spec = { mark: 'bar' };

    expect(
      panelToVisualizationData(
        { type: VEGA_EMBEDDABLE_TYPE, config: { spec: { format: 'json', value: spec } } },
        { title: 'Bars' }
      )
    ).toEqual({
      query: '',
      renderer: 'vega',
      visualization: { title: 'Bars', spec: JSON.stringify(spec, null, 2) },
    });
  });

  it('stores a by-reference Vega panel as an embeddable', () => {
    const config = { ref_id: 'vega-1' };

    expect(panelToVisualizationData({ type: VEGA_EMBEDDABLE_TYPE, config })).toEqual({
      query: '',
      renderer: 'embeddable',
      visualization: { type: VEGA_EMBEDDABLE_TYPE, config },
    });
  });

  it('stores any other panel as an embeddable', () => {
    const config = { id: 'search-1' };
    const timeRange = { from: 'now-15m', to: 'now' };

    expect(
      panelToVisualizationData({ type: 'search', config }, { title: 'Logs', time_range: timeRange })
    ).toEqual({
      query: '',
      time_range: timeRange,
      renderer: 'embeddable',
      title: 'Logs',
      visualization: { type: 'search', config },
    });
  });
});
