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
import { fireEvent, render, screen } from '@testing-library/react';

import { createMockDatasource, createMockFramePublicAPI } from '../../../mocks';
import { createXYOverlayProviderRegistry } from '../../../xy_overlay_providers';
import { getConfigurableOverlayProviders, XyOverlaySettings } from './overlay_settings';

const PROVIDER_ID = 'metricsExemplars.exemplars';
const ESQL_QUERY = { esql: 'TS metrics-* | STATS AVG(duration) BY TBUCKET(1m)' };

/** A frame whose layers report the given ES|QL query, in the order the layers are listed. */
const frameWith = (...queries: Array<string | undefined>) =>
  createMockFramePublicAPI({
    datasourceLayers: Object.fromEntries(
      queries.map((esql, index) => {
        const datasource = createMockDatasource('textBased').publicAPIMock;
        datasource.getSourceQuery.mockReturnValue(esql ? { esql } : undefined);
        return [`layer-${index}`, datasource];
      })
    ),
  });

const testState = (
  overlayProviders?: XYVisualizationState['overlayProviders'],
  layerIds: string[] = ['layer-0']
): XYVisualizationState => ({
  legend: { isVisible: true, position: Position.Right },
  valueLabels: 'hide',
  preferredSeriesType: 'bar',
  layers: layerIds.map((layerId) => ({
    seriesType: 'bar',
    layerType: LayerTypes.DATA,
    layerId,
    xAccessor: 'foo',
    accessors: ['bar'],
  })),
  overlayProviders,
});

const createProvider = (
  configuration: LensXYOverlayProvider['configuration']
): LensXYOverlayProvider => ({
  id: PROVIDER_ID,
  isApplicable: () => true,
  fetchOverlay: async () => undefined,
  configuration,
});

const createRegistry = (...providers: LensXYOverlayProvider[]) => {
  const registry = createXYOverlayProviderRegistry();
  providers.forEach((provider) => registry.register(provider));
  return registry;
};

const exemplarsConfiguration = {
  label: 'Exemplars',
  description: 'Sample measurements drawn on the chart.',
  isConfigurable: ({ esql }: { esql: string }) => esql.includes('STATS'),
};

describe('getConfigurableOverlayProviders', () => {
  const registry = createRegistry(createProvider(exemplarsConfiguration));

  it('keeps the providers that offer a switch for the chart', () => {
    expect(
      getConfigurableOverlayProviders({
        registry,
        state: testState(),
        frame: frameWith(ESQL_QUERY.esql),
      }).map(({ id }) => id)
    ).toEqual([PROVIDER_ID]);
  });

  it('reads each layer query, not just the first one', () => {
    expect(
      getConfigurableOverlayProviders({
        registry,
        state: testState(undefined, ['layer-0', 'layer-1']),
        frame: frameWith('FROM logs-* | STATS COUNT(*)', ESQL_QUERY.esql),
      }).map(({ id }) => id)
    ).toEqual([PROVIDER_ID]);
  });

  it('offers nothing on a chart that is not built from ES|QL', () => {
    expect(
      getConfigurableOverlayProviders({
        registry,
        state: testState(),
        frame: frameWith(undefined),
      })
    ).toEqual([]);
  });
});

describe('XyOverlaySettings', () => {
  const renderSettings = (state: XYVisualizationState, setState = jest.fn()) => {
    render(
      <XyOverlaySettings
        state={state}
        setState={setState}
        frame={frameWith(ESQL_QUERY.esql)}
        xyOverlayProviderRegistry={createRegistry(createProvider(exemplarsConfiguration))}
      />
    );
    return setState;
  };

  it('shows the switch on when the chart has nothing saved', () => {
    renderSettings(testState());

    expect(screen.getByTestId(`lnsXYOverlayProviderSwitch-${PROVIDER_ID}`)).toBeChecked();
  });

  it('shows the switch off when the chart has it saved off', () => {
    renderSettings(testState({ [PROVIDER_ID]: false }));

    expect(screen.getByTestId(`lnsXYOverlayProviderSwitch-${PROVIDER_ID}`)).not.toBeChecked();
  });

  it('saves the switch on the chart', () => {
    const setState = renderSettings(testState());

    fireEvent.click(screen.getByTestId(`lnsXYOverlayProviderSwitch-${PROVIDER_ID}`));

    expect(setState).toHaveBeenCalledWith(
      expect.objectContaining({ overlayProviders: { [PROVIDER_ID]: false } })
    );
  });
});
