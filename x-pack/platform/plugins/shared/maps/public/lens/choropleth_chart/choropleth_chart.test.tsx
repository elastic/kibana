/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import type { CustomPaletteParams, PaletteOutput } from '@kbn/coloring';
import type { Datatable } from '@kbn/expressions-plugin/common';
import { VECTOR_STYLES } from '../../../common';
import { ChoroplethChart, toCustomColorRamp } from './choropleth_chart';
import { getExpressionFunction } from './expression_function';
import { getVisualization } from './visualization';
import { PassiveMap } from '../passive_map';

jest.mock('../passive_map', () => ({
  PassiveMap: jest.fn(() => <div data-test-subj="passiveMap" />),
}));

const DATA: Datatable = {
  type: 'datatable',
  columns: [
    { id: 'country', name: 'Country', meta: { type: 'string' } },
    { id: 'p75', name: 'LCP (p75)', meta: { type: 'number' } },
  ],
  rows: [
    { country: 'DE', p75: 1800 },
    { country: 'US', p75: 3200 },
    { country: 'BR', p75: 4500 },
  ],
};

const CWV_PALETTE: PaletteOutput<CustomPaletteParams> = {
  type: 'palette',
  name: 'custom',
  params: {
    name: 'custom',
    reverse: false,
    rangeType: 'number',
    rangeMin: 0,
    rangeMax: null as unknown as number,
    continuity: 'above',
    stops: [
      { stop: 2500, color: '#00BF6F' },
      { stop: 4000, color: '#FEC514' },
      { stop: null as unknown as number, color: '#BD271E' },
    ],
    colorStops: [
      { stop: 0, color: '#00BF6F' },
      { stop: 2500, color: '#FEC514' },
      { stop: 4000, color: '#BD271E' },
    ],
  },
};

describe('toCustomColorRamp', () => {
  it('converts a custom absolute palette into ordinal color stops', () => {
    expect(toCustomColorRamp(CWV_PALETTE, DATA, 'p75')).toEqual([
      { stop: 0, color: '#00BF6F' },
      { stop: 2500, color: '#FEC514' },
      { stop: 4000, color: '#BD271E' },
    ]);
  });

  it('derives a finite lower bound when the first step is open-ended below', () => {
    const openLower: PaletteOutput<CustomPaletteParams> = {
      ...CWV_PALETTE,
      params: {
        ...CWV_PALETTE.params,
        colorStops: [
          { stop: null as unknown as number, color: '#00BF6F' },
          { stop: 2500, color: '#FEC514' },
        ],
      },
    };
    expect(toCustomColorRamp(openLower, DATA, 'p75')).toEqual([
      { stop: 0, color: '#00BF6F' },
      { stop: 2500, color: '#FEC514' },
    ]);
  });

  it('returns undefined for non-custom or percentage palettes', () => {
    expect(toCustomColorRamp(undefined, DATA, 'p75')).toBeUndefined();
    expect(
      toCustomColorRamp(
        { ...CWV_PALETTE, params: { ...CWV_PALETTE.params, rangeType: 'percent' } },
        DATA,
        'p75'
      )
    ).toBeUndefined();
  });
});

describe('lens_choropleth_chart expression function', () => {
  it('deserializes the palette argument onto args.palette', () => {
    const fn = getExpressionFunction();
    const rendered = fn.fn(
      DATA,
      {
        title: 'LCP by country',
        description: '',
        layerId: 'layer1',
        emsLayerId: 'world_countries',
        emsField: 'iso2',
        regionAccessor: 'country',
        valueAccessor: 'p75',
        palette: JSON.stringify(CWV_PALETTE),
      },
      {} as never
    ) as { value: { args: { palette?: PaletteOutput<CustomPaletteParams> } } };

    expect(rendered.value.args.palette).toEqual(CWV_PALETTE);
  });
});

describe('ChoroplethChart', () => {
  beforeEach(() => {
    jest.mocked(PassiveMap).mockClear();
  });

  it('configures custom_color_ramp when a custom absolute palette is supplied', () => {
    render(
      <ChoroplethChart
        data={DATA}
        args={{
          title: 'LCP by country',
          description: '',
          layerId: 'layer1',
          emsLayerId: 'world_countries',
          emsField: 'iso2',
          regionAccessor: 'country',
          valueAccessor: 'p75',
          palette: CWV_PALETTE,
        }}
        formatFactory={{} as never}
        uiSettings={{} as never}
        emsFileLayers={[]}
        onRenderComplete={jest.fn()}
        viewMode="view"
      />
    );

    const [props] = jest.mocked(PassiveMap).mock.calls[0];
    const style = props.passiveLayer.style;
    if (!style || !('properties' in style)) {
      throw new Error('Expected vector style properties');
    }
    const fillOptions = (style.properties as Record<string, any>)[VECTOR_STYLES.FILL_COLOR].options;
    expect(fillOptions).toMatchObject({
      use_custom_color_ramp: true,
      custom_color_ramp: [
        { stop: 0, color: '#00BF6F' },
        { stop: 2500, color: '#FEC514' },
        { stop: 4000, color: '#BD271E' },
      ],
    });
  });

  it('uses the default palette when no custom palette is supplied', () => {
    render(
      <ChoroplethChart
        data={DATA}
        args={{
          title: 'LCP by country',
          description: '',
          layerId: 'layer1',
          emsLayerId: 'world_countries',
          emsField: 'iso2',
          regionAccessor: 'country',
          valueAccessor: 'p75',
        }}
        formatFactory={{} as never}
        uiSettings={{} as never}
        emsFileLayers={[]}
        onRenderComplete={jest.fn()}
        viewMode="view"
      />
    );

    const [props] = jest.mocked(PassiveMap).mock.calls[0];
    const style = props.passiveLayer.style;
    if (!style || !('properties' in style)) {
      throw new Error('Expected vector style properties');
    }
    const fillOptions = (style.properties as Record<string, any>)[VECTOR_STYLES.FILL_COLOR].options;
    expect(fillOptions.use_custom_color_ramp).toBe(false);
    expect(fillOptions.custom_color_ramp).toBeUndefined();
  });
});

describe('lnsChoropleth visualization palette lifecycle', () => {
  const viz = getVisualization({ paletteService: {} as never, theme: {} as never });

  it('drops palette when setDimension replaces the metric column', () => {
    const prevState = {
      layerId: 'layer1',
      layerType: 'data' as const,
      regionAccessor: 'country',
      valueAccessor: 'lcp',
      palette: CWV_PALETTE,
    };

    const replaced = viz.setDimension?.({
      columnId: 'count',
      groupId: 'metric',
      layerId: 'layer1',
      prevState,
      frame: {} as never,
    });
    expect(replaced?.valueAccessor).toBe('count');
    expect(replaced?.palette).toBeUndefined();

    const unchanged = viz.setDimension?.({
      columnId: 'lcp',
      groupId: 'metric',
      layerId: 'layer1',
      prevState,
      frame: {} as never,
    });
    expect(unchanged?.palette).toEqual(CWV_PALETTE);
  });
});
