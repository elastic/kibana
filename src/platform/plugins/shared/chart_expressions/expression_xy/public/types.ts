/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IconType } from '@elastic/eui';
import type { DataPublicPluginSetup } from '@kbn/data-plugin/public';
import type { FieldFormatsSetup } from '@kbn/field-formats-plugin/public';
import type { ChartsPluginSetup, AnnotationClickTriggerEvent } from '@kbn/charts-plugin/public';
import type { IFieldFormat, SerializedFieldFormat } from '@kbn/field-formats-plugin/common';
import type {
  CellValueContext,
  RangeSelectContext,
  ValueClickContext,
  MultiValueClickContext,
} from '@kbn/embeddable-plugin/public';
import type { ExpressionsServiceStart, ExpressionsSetup } from '@kbn/expressions-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import type { XYOverlayDatum } from '../common';

export interface SetupDeps {
  expressions: ExpressionsSetup;
  data: DataPublicPluginSetup;
  fieldFormats: FieldFormatsSetup;
  charts: ChartsPluginSetup;
}

export interface StartDeps {
  expression: ExpressionsServiceStart;
}

export type StartServices = Pick<CoreStart, 'analytics' | 'i18n' | 'theme' | 'userProfile'>;

export type ExpressionXyPluginSetup = void;
export type ExpressionXyPluginStart = void;

export interface FilterEvent {
  name: 'filter';
  data: ValueClickContext['data'];
}

export interface MultiFilterEvent {
  name: 'multiFilter';
  data: MultiValueClickContext['data'];
}

export interface BrushEvent {
  name: 'brush';
  data: RangeSelectContext['data'];
}

export interface AnnotationClickEvent {
  name: 'annotationClick';
  data: AnnotationClickTriggerEvent['data'];
}

export interface OverlayPointClickEvent {
  name: 'overlayPointClick';
  data: { overlayId: string; layerId: string; datum: XYOverlayDatum };
}

/** A click on markers or ranges of an annotations overlay: the overlay's original rows that were hit. */
export interface OverlayAnnotationClickEvent {
  name: 'overlayAnnotationClick';
  data: { overlayId: string; layerId: string; data: readonly XYOverlayDatum[] };
}

export type FormatFactory = (mapping?: SerializedFieldFormat) => IFieldFormat;

export interface OperationDescriptor extends Operation {
  hasTimeShift: boolean;
}

export type SortingHint = 'version';
export type FieldOnlyDataType = 'document' | 'ip' | 'histogram' | 'geo_point' | 'geo_shape';
export type DataType = 'string' | 'number' | 'date' | 'boolean' | FieldOnlyDataType;

export interface OperationMetadata {
  // The output of this operation will have this data type
  dataType: DataType;
  // A bucketed operation is grouped by duplicate values, otherwise each row is
  // treated as unique
  isBucketed: boolean;
  /**
   * ordinal: Each name is a unique value, but the names are in sorted order, like "Top values"
   * interval: Histogram data, like date or number histograms
   * ratio: Most number data is rendered as a ratio that includes 0
   */
  scale?: 'ordinal' | 'interval' | 'ratio';
  // Extra meta-information like cardinality, color
  // TODO currently it's not possible to differentiate between a field from a raw
  // document and an aggregated metric which might be handy in some cases. Once we
  // introduce a raw document datasource, this should be considered here.
  isStaticValue?: boolean;
}

export interface Operation extends OperationMetadata {
  // User-facing label for the operation
  label: string;
  sortingHint?: SortingHint;
}

/**
 * A visualization type advertised to the user in the chart switcher
 */
export interface VisualizationType {
  /**
   * Unique id of the visualization type within the visualization defining it
   */
  id: string;
  /**
   * Icon used in the chart switcher
   */
  icon: IconType;
  /**
   * Visible label used in the chart switcher and above the workspace panel in collapsed state
   */
  label: string;
  /**
   * Optional label used in visualization type search if chart switcher is expanded and for tooltips
   */
  fullLabel?: string;
  /**
   * The group the visualization belongs to
   */
  groupLabel: string;
  /**
   * The priority of the visualization in the list (global priority)
   * Higher number means higher priority. When omitted defaults to 0
   */
  sortPriority?: number;
  /**
   * Indicates if visualization is in the experimental stage.
   */
  showExperimentalBadge?: boolean;
}

export interface CellValueAction {
  id: string;
  type?: string;
  iconType: string;
  displayName: string;
  execute: (data: CellValueContext['data']) => void;
}

export type LayerCellValueActions = CellValueAction[][];

export type GetCompatibleCellValueActions = (
  data: CellValueContext['data']
) => Promise<CellValueAction[]>;
