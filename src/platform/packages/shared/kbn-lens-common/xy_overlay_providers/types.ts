/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KibanaExecutionContext } from '@kbn/core/public';
import type { Filter, Query, TimeRange } from '@kbn/es-query';
import type { ESQLControlVariable } from '@kbn/esql-types';
import type { Datatable, DatatableRow } from '@kbn/expressions-plugin/common';

/**
 * Narrow, stable view of an XY chart layer exposed to overlay providers, so they never read Lens internal state.
 * Only ES|QL layers are exposed: form-based layers are never passed to providers.
 */
export interface LensXYOverlayLayer {
  readonly layerId: string;
  readonly esql: string;
}

/**
 * Everything an overlay provider can inspect to decide whether it applies to an XY chart.
 */
export interface LensXYOverlayMatchContext {
  readonly layers: readonly LensXYOverlayLayer[];
  /**
   * Identifies the surface rendering the chart (Discover, Dashboards, ...). Merged with the app-level
   * context, so a chart hosted directly by an app has `type: 'application'` and the app id as `name`.
   */
  readonly executionContext?: KibanaExecutionContext;
}

/**
 * How a request made through `executeEsql` is labelled in the Inspector.
 */
export interface LensXYOverlayRequestMeta {
  readonly title: string;
  readonly description?: string;
}

/**
 * Context passed to an overlay provider when fetching its overlay for one layer.
 */
export interface LensXYOverlayFetchContext {
  readonly layer: LensXYOverlayLayer;
  readonly timeRange?: TimeRange;
  /** Filters applied to the layer: empty when the layer ignores global filters. */
  readonly filters: readonly Filter[];
  /** KQL / Lucene queries applied to the layer: empty when the layer ignores global filters. */
  readonly queries: readonly Query[];
  readonly esqlVariables?: readonly ESQLControlVariable[];
  readonly abortSignal: AbortSignal;
  /**
   * Runs an ES|QL query with the same search scope, session and datatable mapping as the chart,
   * and lists the request in the chart Inspector under `meta.title`.
   */
  readonly executeEsql: (esql: string, meta: LensXYOverlayRequestMeta) => Promise<Datatable>;
}

/** A row of overlay data, drawn as is and sent back untouched on click. */
export type LensXYOverlayDatum = DatatableRow;

/** Reads a coordinate from a datum: a column name, or a function for values that need converting. */
export type LensXYOverlayAccessor = string | ((datum: LensXYOverlayDatum) => number);

/**
 * Points drawn over an XY chart, bound to the Y axis of the layer they belong to.
 */
export interface LensXYPointsOverlay {
  readonly type: 'points';
  readonly providerId: string;
  readonly layerId: string;
  readonly title: string;
  readonly data: LensXYOverlayDatum[];
  /** On time charts, must read a timestamp in milliseconds. */
  readonly xAccessor: LensXYOverlayAccessor;
  readonly yAccessor: LensXYOverlayAccessor;
  /** True when the owning provider has an `onPointClick` callback. */
  readonly clickable: boolean;
}

export type LensXYOverlay = LensXYPointsOverlay;

/** Overlay as returned by a provider; Lens adds the owning provider and layer ids, and whether points are clickable. */
export type LensXYOverlayData = Omit<LensXYOverlay, 'providerId' | 'layerId' | 'clickable'>;

export interface LensXYOverlayPointClickEvent {
  readonly providerId: string;
  readonly layerId: string;
  /** The clicked datum, the same object the provider returned in `data`. */
  readonly datum: LensXYOverlayDatum;
}

/**
 * Offers a switch for the provider in the configuration flyout of the charts it can be configured on.
 */
export interface LensXYOverlayProviderConfiguration {
  /** Label of the switch. */
  readonly label: string;
  /** Short text under the label. */
  readonly description?: string;
  /**
   * Whether the chart gets the switch. The configuration flyout doesn't know the surface the chart
   * will be rendered on, so this rule only sees the layer.
   */
  readonly isConfigurable: (layer: LensXYOverlayLayer) => boolean;
}

/**
 * Draws an overlay on top of existing Lens XY charts, the only charts that render overlays.
 * Lens evaluates `isApplicable` at render time for every layer of every XY chart.
 *
 * @experimental
 */
export interface LensXYOverlayProvider {
  /** Namespaced id, e.g. `observability.exemplars`. */
  readonly id: string;
  readonly isApplicable: (context: LensXYOverlayMatchContext, layer: LensXYOverlayLayer) => boolean;
  /** Resolves to undefined when there is nothing to draw. Rejections never break the base chart. */
  readonly fetchOverlay: (
    context: LensXYOverlayFetchContext
  ) => Promise<LensXYOverlayData | undefined>;
  readonly onPointClick?: (event: LensXYOverlayPointClickEvent) => void;
  /** Set it to let users turn the overlay off from the chart's configuration flyout. */
  readonly configuration?: LensXYOverlayProviderConfiguration;
}

/**
 * Switches keyed by overlay provider id, either saved in the chart or set by the host rendering it.
 * `false` turns a provider off; `true` or a missing entry lets its rules decide.
 */
export type LensXYOverlayProvidersConfig = Readonly<Record<string, boolean>>;
