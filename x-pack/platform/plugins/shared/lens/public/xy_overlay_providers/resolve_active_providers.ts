/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaExecutionContext } from '@kbn/core/public';
import {
  getTextBasedLayerQueriesById,
  type LensXYOverlayProvider,
  type LensXYOverlayLayer,
  type LensXYFormBasedOverlayLayer,
  type LensXYOverlayMatchContext,
  type LensXYOverlayProvidersConfig,
  type MinimalLensAttributes,
} from '@kbn/lens-common';
import { toError, type XYOverlayProviderFailure } from './run_active_providers';

export interface ActiveXYOverlayProvider {
  readonly provider: LensXYOverlayProvider;
  readonly layer: LensXYOverlayLayer;
}

/** Only XY charts render overlays, so providers are never evaluated on other visualizations. */
const OVERLAY_VISUALIZATION_TYPE = 'lnsXY';

export const isXYOverlayChart = ({
  visualizationType,
}: {
  readonly visualizationType: string | null;
}): boolean => visualizationType === OVERLAY_VISUALIZATION_TYPE;

interface GetXYOverlayMatchContextParams {
  readonly attributes: MinimalLensAttributes & { readonly visualizationType: string | null };
  readonly executionContext?: KibanaExecutionContext;
  /** Form-based data layers with their data views already resolved, see `getFormBasedOverlayLayers`. */
  readonly formBasedLayers?: readonly LensXYFormBasedOverlayLayer[];
}

/** Builds the read-only view of an XY chart that provider rules are evaluated against. */
export const getXYOverlayMatchContext = ({
  attributes,
  executionContext,
  formBasedLayers = [],
}: GetXYOverlayMatchContextParams): LensXYOverlayMatchContext | undefined => {
  if (!isXYOverlayChart(attributes)) {
    return undefined;
  }
  const esqlLayers = Object.entries(getTextBasedLayerQueriesById(attributes)).map(
    ([layerId, { esql }]): LensXYOverlayLayer => ({ type: 'esql', layerId, esql })
  );
  return { layers: [...esqlLayers, ...formBasedLayers], executionContext };
};

interface ResolveActiveProvidersParams {
  readonly providers: readonly LensXYOverlayProvider[];
  readonly context: LensXYOverlayMatchContext;
  readonly runtimeConfig?: LensXYOverlayProvidersConfig;
}

export interface ResolvedXYOverlayProviders {
  readonly activeProviders: ActiveXYOverlayProvider[];
  /** Providers whose `isApplicable` threw; they are skipped for that layer. */
  readonly failures: XYOverlayProviderFailure[];
}

/** Returns every provider/layer pair whose rules match the chart, in registration order. */
export const resolveActiveProviders = ({
  providers,
  context,
  runtimeConfig,
}: ResolveActiveProvidersParams): ResolvedXYOverlayProviders => {
  const activeProviders: ActiveXYOverlayProvider[] = [];
  const failures: XYOverlayProviderFailure[] = [];

  for (const provider of providers) {
    if (runtimeConfig?.[provider.id] === false) {
      continue;
    }
    for (const layer of context.layers) {
      try {
        if (provider.isApplicable(context, layer)) {
          activeProviders.push({ provider, layer });
        }
      } catch (error) {
        failures.push({ providerId: provider.id, layerId: layer.layerId, error: toError(error) });
      }
    }
  }

  return { activeProviders, failures };
};
