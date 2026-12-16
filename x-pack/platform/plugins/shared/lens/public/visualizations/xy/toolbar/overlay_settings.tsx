/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { EuiFormRow, EuiSwitch } from '@elastic/eui';
import { isOfAggregateQueryType } from '@kbn/es-query';
import type {
  FramePublicAPI,
  LensXYOverlayLayer,
  VisualizationToolbarProps,
  XYVisualizationState,
} from '@kbn/lens-common';
import {
  resolveConfigurableProviders,
  type ConfigurableOverlayProvider,
  type XYOverlayProviderRegistry,
} from '../../../xy_overlay_providers';
import { getDataLayers } from '../visualization_helpers';

interface GetConfigurableOverlayProvidersParams {
  registry: XYOverlayProviderRegistry;
  state: XYVisualizationState;
  frame: FramePublicAPI;
}

/**
 * The providers that offer a switch for the chart being edited. Only ES|QL layers are passed on,
 * the same ones the renderer shows a provider.
 */
export const getConfigurableOverlayProviders = ({
  registry,
  state,
  frame,
}: GetConfigurableOverlayProvidersParams): ConfigurableOverlayProvider[] => {
  const layers: LensXYOverlayLayer[] = getDataLayers(state.layers).flatMap(({ layerId }) => {
    const query = frame.datasourceLayers[layerId]?.getSourceQuery();
    return query && isOfAggregateQueryType(query) ? [{ layerId, esql: query.esql }] : [];
  });

  return resolveConfigurableProviders(registry.getAll(), layers);
};

export type XyOverlaySettingsProps = VisualizationToolbarProps<XYVisualizationState> & {
  xyOverlayProviderRegistry: XYOverlayProviderRegistry;
};

export const XyOverlaySettings: React.FC<XyOverlaySettingsProps> = ({
  state,
  setState,
  frame,
  xyOverlayProviderRegistry,
}) => {
  const providers = getConfigurableOverlayProviders({
    registry: xyOverlayProviderRegistry,
    state,
    frame,
  });

  return (
    <>
      {providers.map(({ id, configuration }) => (
        <EuiFormRow
          key={id}
          display="columnCompressed"
          label={configuration.label}
          helpText={configuration.description}
          fullWidth
        >
          <EuiSwitch
            compressed
            data-test-subj={`lnsXYOverlayProviderSwitch-${id}`}
            label={configuration.label}
            showLabel={false}
            checked={state.overlayProviders?.[id] !== false}
            onChange={(event) =>
              setState({
                ...state,
                overlayProviders: { ...state.overlayProviders, [id]: event.target.checked },
              })
            }
          />
        </EuiFormRow>
      ))}
    </>
  );
};
