/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { Position } from '@elastic/charts';
import { LayerTypes } from '@kbn/expression-xy-plugin/public';
import type { LensXYOverlayProvider, XYVisualizationState } from '@kbn/lens-common';
import { render, screen } from '@testing-library/react';

import { createMockDatasource, createMockFramePublicAPI } from '../../../mocks';
import { createXYOverlayProviderRegistry } from '../../../xy_overlay_providers';
import { XyFlyoutToolbar } from './xy_flyout_toolbar';

const ESQL_QUERY = { esql: 'TS metrics-* | STATS AVG(duration) BY TBUCKET(1m)' };

const state: XYVisualizationState = {
  legend: { isVisible: true, position: Position.Right },
  valueLabels: 'hide',
  preferredSeriesType: 'bar',
  layers: [
    {
      seriesType: 'bar',
      layerType: LayerTypes.DATA,
      layerId: 'layer-0',
      xAccessor: 'foo',
      accessors: ['bar'],
    },
  ],
};

const exemplarsProvider: LensXYOverlayProvider = {
  id: 'metricsExemplars.exemplars',
  isApplicable: () => true,
  fetchOverlay: async () => undefined,
  configuration: {
    label: 'Exemplars',
    isConfigurable: ({ esql }) => esql.includes('STATS'),
  },
};

const renderToolbar = (providers: LensXYOverlayProvider[] = []) => {
  const registry = createXYOverlayProviderRegistry();
  providers.forEach((provider) => registry.register(provider));

  const datasource = createMockDatasource('textBased').publicAPIMock;
  datasource.getSourceQuery.mockReturnValue(ESQL_QUERY);
  const frame = createMockFramePublicAPI({ datasourceLayers: { 'layer-0': datasource } });

  render(
    <XyFlyoutToolbar
      state={state}
      setState={jest.fn()}
      frame={frame}
      isInlineEditing={false}
      xyOverlayProviderRegistry={registry}
    />
  );
};

describe('XyFlyoutToolbar', () => {
  it('always offers legend and style', () => {
    renderToolbar();

    expect(screen.getByRole('button', { name: 'Legend' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Style' })).toBeInTheDocument();
  });

  it('hides the overlays button when no provider offers a switch', () => {
    renderToolbar();

    expect(screen.queryByRole('button', { name: 'Overlays' })).not.toBeInTheDocument();
  });

  it('shows the overlays button when a provider offers a switch', () => {
    renderToolbar([exemplarsProvider]);

    expect(screen.getByRole('button', { name: 'Overlays' })).toBeInTheDocument();
  });
});
