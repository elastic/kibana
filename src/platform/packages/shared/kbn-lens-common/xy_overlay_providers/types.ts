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

/** The hovered point of an overlay. */
export interface LensXYOverlayTooltipPoint {
  readonly datum: LensXYOverlayDatum;
  /** The point's Y value, formatted the way the chart formats that axis. */
  readonly formattedValue: string;
}

/** A label and a value, drawn as one row of a point's tooltip. */
export interface LensXYOverlayTooltipRow {
  readonly label: string;
  readonly value: string;
}

/**
 * Gives each point its own tooltip: these rows, under the overlay title,
 * replace the chart default tooltip while the point is hovered.
 */
export type LensXYOverlayGetTooltip = (
  point: LensXYOverlayTooltipPoint
) => readonly LensXYOverlayTooltipRow[];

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
  readonly getPointTooltip?: LensXYOverlayGetTooltip;
  /** True when the owning provider handles point clicks. */
  readonly clickable: boolean;
}

export type LensXYOverlay = LensXYPointsOverlay;

/**
 * Overlay as returned by a provider; Lens adds the owning provider and layer ids, whether points are clickable,
 * and the provider's tooltip rows.
 */
export type LensXYOverlayData = Omit<
  LensXYOverlay,
  'providerId' | 'layerId' | 'clickable' | 'getPointTooltip'
>;

export interface LensXYOverlayPointClickEvent {
  readonly providerId: string;
  readonly layerId: string;
  /** The clicked datum, the same object the provider returned in `data`. */
  readonly datum: LensXYOverlayDatum;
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
  /** Resolves to undefined when there is nothing to draw. Rejections never break the base chart. */
  readonly fetchOverlay: (
    context: LensXYOverlayFetchContext
  ) => Promise<LensXYOverlayData | undefined>;
  /**
   * Makes the overlay points interactive. The tooltip sits next to the click handler and needs it,
   * so a point that shows details on hover always does something when it is clicked.
   */
  readonly pointInteraction?: {
    readonly onClick: (event: LensXYOverlayPointClickEvent) => void;
    readonly getTooltip?: LensXYOverlayGetTooltip;
  };
}

/**
 * Runtime-only switches set by the host rendering the chart, keyed by overlay provider id.
 * `false` turns a provider off; `true` or a missing entry lets its rules decide.
 */
export type LensXYOverlayProvidersConfig = Readonly<Record<string, boolean>>;
