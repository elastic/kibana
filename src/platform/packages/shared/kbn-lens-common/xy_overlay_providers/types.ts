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

/** An ES|QL layer, as exposed to overlay providers. */
export interface LensXYEsqlOverlayLayer {
  readonly type: 'esql';
  readonly layerId: string;
  readonly esql: string;
}

/** A form-based (data view) layer, as exposed to overlay providers. */
export interface LensXYFormBasedOverlayLayer {
  readonly type: 'formBased';
  readonly layerId: string;
  readonly dataViewId: string;
  /** The data view's index pattern, for example `logs-*,metrics-*`. */
  readonly indexPattern: string;
  /** The field of the layer's date histogram, else the data view's time field. */
  readonly timeField?: string;
}

/**
 * Narrow, stable view of an XY chart layer exposed to overlay providers, so they never read Lens
 * internal state. Narrow on `type` before reading layer-specific fields.
 */
export type LensXYOverlayLayer = LensXYEsqlOverlayLayer | LensXYFormBasedOverlayLayer;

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

/** How annotation overlay markers and ranges look; one style for the whole overlay. */
export interface LensXYAnnotationsOverlayStyle {
  /** Line and icon colour; ranges use it as their fill, so give it transparency, e.g. `#BD271E1A`. */
  readonly color?: string;
  /** A Lens annotation icon name, e.g. `alert`, `flag`, `triangle`. Points only. */
  readonly icon?: string;
  readonly lineStyle?: 'solid' | 'dashed' | 'dotted';
  readonly lineWidth?: number;
}

/**
 * Vertical markers and time ranges drawn over an XY chart like Lens event annotations. They need no Y value and
 * do not change the X domain. Time charts only.
 */
export interface LensXYAnnotationsOverlay {
  readonly type: 'annotations';
  readonly providerId: string;
  readonly layerId: string;
  readonly title: string;
  readonly data: LensXYOverlayDatum[];
  /** Reads the start, a timestamp in milliseconds. */
  readonly timeAccessor: LensXYOverlayAccessor;
  /** Reads the end. A row with an end draws a range; a row without one draws a marker. */
  readonly endTimeAccessor?: LensXYOverlayAccessor;
  /** Marker and tooltip label: fixed text, or read from each row. Defaults to `title`. */
  readonly label?: string | ((datum: LensXYOverlayDatum) => string);
  /** Columns of `data` listed in the tooltip, by name. */
  readonly tooltipColumns?: readonly string[];
  readonly style?: LensXYAnnotationsOverlayStyle;
  /** True when the owning provider has an `onAnnotationClick` callback. */
  readonly clickable: boolean;
}

export type LensXYOverlay = LensXYPointsOverlay | LensXYAnnotationsOverlay;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Overlay as returned by a provider; Lens adds the owning provider and layer ids, and whether it is clickable. */
export type LensXYOverlayData = DistributiveOmit<
  LensXYOverlay,
  'providerId' | 'layerId' | 'clickable'
>;

export interface LensXYOverlayPointClickEvent {
  readonly providerId: string;
  readonly layerId: string;
  /** The clicked datum, the same object the provider returned in `data`. */
  readonly datum: LensXYOverlayDatum;
}

export interface LensXYOverlayAnnotationClickEvent {
  readonly providerId: string;
  readonly layerId: string;
  /**
   * The clicked rows, the same objects the provider returned in `data`: one for a range or a single
   * marker, every row of the bucket for a grouped marker.
   */
  readonly data: readonly LensXYOverlayDatum[];
}

/**
 * Draws an overlay on top of existing Lens XY charts, the only charts that render overlays.
 * Nothing is persisted: Lens evaluates `isApplicable` at render time for every layer of every XY chart.
 *
 * @experimental
 */
export interface LensXYOverlayProvider {
  /** Namespaced id, e.g. `observability.exemplars`. */
  readonly id: string;
  readonly isApplicable: (context: LensXYOverlayMatchContext, layer: LensXYOverlayLayer) => boolean;
  /**
   * Resolves to one overlay, several (for example ranges and markers in different styles), or undefined when
   * there is nothing to draw. Rejections never break the base chart.
   */
  readonly fetchOverlay: (
    context: LensXYOverlayFetchContext
  ) => Promise<LensXYOverlayData | readonly LensXYOverlayData[] | undefined>;
  readonly onPointClick?: (event: LensXYOverlayPointClickEvent) => void;
  readonly onAnnotationClick?: (event: LensXYOverlayAnnotationClickEvent) => void;
}

/**
 * Runtime-only switches set by the host rendering the chart, keyed by overlay provider id.
 * `false` turns a provider off; `true` or a missing entry lets its rules decide.
 */
export type LensXYOverlayProvidersConfig = Readonly<Record<string, boolean>>;
