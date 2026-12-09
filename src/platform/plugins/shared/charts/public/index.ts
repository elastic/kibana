/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// TODO: https://github.com/elastic/kibana/issues/110891

import type {
  RangeSelectContext,
  ValueClickContext,
  MultiValueClickContext,
} from '@kbn/embeddable-plugin/public';
import { ChartsPlugin } from './plugin';

export const plugin = () => new ChartsPlugin();

export type { ChartsPluginSetup, ChartsPluginStart } from './plugin';

export {
  createColorPalette,
  seedColors,
  CurrentTime,
  EmptyPlaceholder,
  useCommonChartStyles,
  Endzones,
  getAdjustedInterval,
  renderEndzoneTooltip,
  Warnings,
  ColorPickerLazy,
  ColorPicker,
  LegendToggleLazy,
  LegendToggle,
} from './static';
export { lightenColor } from './services/palettes/lighten_color';
export { decreaseOpacity } from './services/palettes/decrease_opacity';
export { COMPATIBILITY_PALETTE_ID } from './services/palettes/palettes';
export { useActiveCursor } from './services/active_cursor';

export interface ClickTriggerEvent {
  name: 'filter';
  data: ValueClickContext['data'];
}

export interface BrushTriggerEvent {
  name: 'brush';
  data: RangeSelectContext['data'];
}

export interface MultiClickTriggerEvent {
  name: 'multiFilter';
  data: MultiValueClickContext['data'];
}

export interface AnnotationClickDatum {
  id: string;
  type: 'point' | 'range';
  time: string;
  endTime?: string;
  label?: string;
  isGrouped?: boolean;
  /** Icon and colour the chart draws the annotation with. */
  icon?: string;
  color?: string;
  /** ID of the Lens layer the annotation belongs to. */
  layerId?: string;
  /** ID of the library annotation group backing that layer, when there is one. */
  groupId?: string;
  /** Query-driven extra fields (keys are the source field names, without a `field:` prefix). */
  extras?: Record<string, unknown>;
  /** Rows of the same bucket the query left out, as the chart's hover counts them. */
  skippedCount?: number;
}

export interface AnnotationClickTriggerEvent {
  name: 'annotationClick';
  data: {
    annotations: AnnotationClickDatum[];
  };
}

export type {
  CustomPaletteArguments,
  CustomPaletteState,
  SystemPaletteArguments,
  ColorSchema,
  RawColorSchema,
  ColorMap,
  ColorSchemaParams,
  Labels,
  Style,
} from '../common';
export {
  paletteIds,
  ColorSchemas,
  vislibColorMaps,
  colorSchemas,
  getHeatmapColors,
  ColorMode,
  LabelRotation,
  defaultCountLabel,
} from '../common';
