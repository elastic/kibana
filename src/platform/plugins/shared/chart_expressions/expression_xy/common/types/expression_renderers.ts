/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CustomAnnotationTooltip } from '@elastic/charts';
import type { Observable } from 'rxjs';
import type { DatatableRow } from '@kbn/expressions-plugin/common';
import type { AllowedChartOverrides, AllowedSettingsOverrides } from '@kbn/charts-plugin/common';
import type {
  ManualPointEventAnnotationArgs,
  PointEventAnnotationRow,
} from '@kbn/event-annotation-plugin/common';
import type { AvailableAnnotationIcon } from '@kbn/event-annotation-common';
import type { XY_VIS_RENDERER } from '../constants';
import type { AllowedXYOverrides, XYProps } from './expression_functions';

export type XYOverlayDatum = DatatableRow;

export type XYOverlayAccessor = string | ((datum: XYOverlayDatum) => number);

/**
 * Points drawn over the chart on the Y axis of the data layer `layerId`.
 * Overlays are provided at render time and never persisted.
 */
export interface XYPointsOverlay {
  readonly type: 'points';
  readonly id: string;
  readonly layerId: string;
  readonly title: string;
  readonly data: XYOverlayDatum[];
  readonly xAccessor: XYOverlayAccessor;
  readonly yAccessor: XYOverlayAccessor;
  /** Whether a click on a point is handled; only then does it take priority over the base series. */
  readonly clickable: boolean;
}

/** How annotation overlay markers and ranges look; one style for the whole overlay. */
export interface XYAnnotationsOverlayStyle {
  readonly color?: string;
  readonly icon?: AvailableAnnotationIcon | string;
  readonly lineStyle?: 'solid' | 'dashed' | 'dotted';
  readonly lineWidth?: number;
}

/**
 * Markers and time ranges drawn over the chart like event annotations, for the data layer `layerId`.
 * They need no Y value and do not change the X domain. Overlays are provided at render time and never persisted.
 */
export interface XYAnnotationsOverlay {
  readonly type: 'annotations';
  readonly id: string;
  readonly layerId: string;
  readonly title: string;
  readonly data: XYOverlayDatum[];
  readonly timeAccessor: XYOverlayAccessor;
  /** A row with an end draws a range; a row without one draws a marker. */
  readonly endTimeAccessor?: XYOverlayAccessor;
  readonly label?: string | ((datum: XYOverlayDatum) => string);
  readonly tooltipColumns?: readonly string[];
  readonly style?: XYAnnotationsOverlayStyle;
  /** Whether a click on a marker or range is handled by the overlay's owner. */
  readonly clickable: boolean;
}

export type XYOverlay = XYPointsOverlay | XYAnnotationsOverlay;

export interface XYChartProps {
  args: XYProps;
  syncTooltips: boolean;
  syncCursor: boolean;
  syncColors: boolean;
  canNavigateToLens?: boolean;
  overrides?: AllowedXYOverrides & AllowedSettingsOverrides & AllowedChartOverrides;
  overlays$?: Observable<readonly XYOverlay[]>;
}

export interface XYRender {
  type: 'render';
  as: typeof XY_VIS_RENDERER;
  value: XYChartProps;
}

export interface MergedAnnotation extends Omit<ManualPointEventAnnotationArgs, 'icon'> {
  timebucket: number;
  position: 'bottom';
  icon?: AvailableAnnotationIcon | string;
  customTooltip: CustomAnnotationTooltip;
  isGrouped: boolean;
  rows: PointEventAnnotationRow[];
}
