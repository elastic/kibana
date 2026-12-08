/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  LensXYOverlayAnnotationClickEvent,
  LensXYOverlayData,
  LensXYOverlayFetchContext,
  LensXYOverlayLayer,
  LensXYOverlay,
  LensXYOverlayPointClickEvent,
  LensXYOverlayProvider,
} from '@kbn/lens-common';
import type { ActiveXYOverlayProvider } from './resolve_active_providers';
import type { XYOverlayProviderRegistry } from './provider_registry';

export interface XYOverlayProviderFailure {
  readonly providerId: string;
  readonly layerId: string;
  readonly error: Error;
}

export interface XYOverlayTruncation {
  readonly providerId: string;
  readonly layerId: string;
  /** Position of the overlay in the provider's result, so several overlays of one provider stay apart. */
  readonly overlayIndex: number;
  readonly title: string;
  /** Points or annotation rows the overlay returned, before the cut. */
  readonly itemCount: number;
}

export interface XYOverlaysRunResult {
  readonly overlays: readonly LensXYOverlay[];
  readonly failures: readonly XYOverlayProviderFailure[];
  /** Overlays that returned more than `MAX_XY_OVERLAY_POINTS` items and were cut to that limit. */
  readonly truncations: readonly XYOverlayTruncation[];
}

interface RunActiveProvidersParams {
  readonly activeProviders: readonly ActiveXYOverlayProvider[];
  readonly abortSignal: AbortSignal;
  readonly getFetchContext: (layer: LensXYOverlayLayer) => LensXYOverlayFetchContext;
}

/** Maximum number of points or annotation rows drawn per overlay; every item is an extra mark on the chart. */
export const MAX_XY_OVERLAY_POINTS = 1000;

const isOverlayList = (
  value: LensXYOverlayData | readonly LensXYOverlayData[]
): value is readonly LensXYOverlayData[] => Array.isArray(value);

/** A provider may resolve to one overlay or several; Lens handles them as a list. */
const toOverlayList = (
  value: LensXYOverlayData | readonly LensXYOverlayData[] | undefined
): readonly LensXYOverlayData[] => {
  if (value === undefined) {
    return [];
  }
  return isOverlayList(value) ? value : [value];
};

/** An overlay is clickable when its provider handles clicks for that overlay's shape. */
const isClickable = (provider: LensXYOverlayProvider, { type }: LensXYOverlayData): boolean =>
  type === 'points'
    ? provider.onPointClick !== undefined
    : provider.onAnnotationClick !== undefined;

export const toError = (reason: unknown): Error =>
  reason instanceof Error ? reason : new Error(String(reason));

/**
 * Fetches all active overlays independently of the base chart and of each other:
 * a failing provider is reported in `failures` and never rejects the whole run.
 */
export const runActiveProviders = async ({
  activeProviders,
  abortSignal,
  getFetchContext,
}: RunActiveProvidersParams): Promise<XYOverlaysRunResult> => {
  const settled = await Promise.allSettled(
    activeProviders.map(async ({ provider, layer }) => {
      const overlays = toOverlayList(await provider.fetchOverlay(getFetchContext(layer)));
      if (overlays.some(({ data }) => !Array.isArray(data))) {
        throw new Error(`The "${provider.id}" overlay has no data array`);
      }
      return overlays;
    })
  );

  if (abortSignal.aborted) {
    return { overlays: [], failures: [], truncations: [] };
  }

  const overlays: LensXYOverlay[] = [];
  const failures: XYOverlayProviderFailure[] = [];
  const truncations: XYOverlayTruncation[] = [];

  settled.forEach((result, index) => {
    const { provider, layer } = activeProviders[index];
    if (result.status === 'rejected') {
      failures.push({
        providerId: provider.id,
        layerId: layer.layerId,
        error: toError(result.reason),
      });
      return;
    }
    result.value.forEach((overlay, overlayIndex) => {
      const { data, title } = overlay;
      if (data.length > MAX_XY_OVERLAY_POINTS) {
        truncations.push({
          providerId: provider.id,
          layerId: layer.layerId,
          overlayIndex,
          title,
          itemCount: data.length,
        });
      }
      overlays.push({
        ...overlay,
        data: data.slice(0, MAX_XY_OVERLAY_POINTS),
        providerId: provider.id,
        layerId: layer.layerId,
        clickable: isClickable(provider, overlay),
      });
    });
  });

  return { overlays, failures, truncations };
};

/** Routes a click on an overlay point to the provider that owns it. */
export const dispatchOverlayPointClick = (
  registry: XYOverlayProviderRegistry,
  event: LensXYOverlayPointClickEvent
): void => {
  registry.get(event.providerId)?.onPointClick?.(event);
};

/** Routes a click on an overlay marker or range to the provider that owns it. */
export const dispatchOverlayAnnotationClick = (
  registry: XYOverlayProviderRegistry,
  event: LensXYOverlayAnnotationClickEvent
): void => {
  registry.get(event.providerId)?.onAnnotationClick?.(event);
};
