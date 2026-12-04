/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import chroma from 'chroma-js';
import { isColorDark } from '@elastic/eui';
import { euiLightVars, euiDarkVars } from '@kbn/ui-theme';

import type {
  DataBounds,
  PaletteRegistry,
  PaletteOutput,
  CustomPaletteParams,
  ColorMapping,
} from '@kbn/coloring';
import {
  getFallbackDataBounds,
  reversePalette,
  getPaletteStops,
  CUSTOM_PALETTE,
  getColorsFromMapping,
  DEFAULT_FALLBACK_PALETTE,
} from '@kbn/coloring';
import { getOriginalId } from '@kbn/transpose-utils';
import type { Datatable, DatatableColumnType } from '@kbn/expressions-plugin/common';
import type { KbnPalettes } from '@kbn/palettes';
import type { DataType, DatasourcePublicAPI, OperationDescriptor } from '@kbn/lens-common';

/**
 * Determines if a data type is numeric.
 */
export const isDataTypeNumeric = (dataType?: string): boolean => dataType === 'number';

/**
 * Returns the number of base colors in the given palette
 */
export const getPaletteColorCount = (palettes: KbnPalettes, paletteName: string): number =>
  palettes.query(paletteName)?.colorCount ?? 10;

/**
 * Returns array of colors for provided palette or colorMapping
 */
export function getPaletteDisplayColors(
  paletteService: PaletteRegistry,
  palettes: KbnPalettes,
  isDarkMode: boolean,
  palette?: PaletteOutput<CustomPaletteParams>,
  colorMapping?: ColorMapping.Config
): string[] {
  const paletteName = palette?.name || DEFAULT_FALLBACK_PALETTE;
  return colorMapping
    ? getColorsFromMapping(palettes, isDarkMode, colorMapping)
    : palette?.name === CUSTOM_PALETTE
      ? (palette?.params?.stops?.map(({ color }) => color) ?? [])
      : paletteService
          .get(paletteName)
          .getCategoricalColors(
            palette?.params?.steps || getPaletteColorCount(palettes, paletteName)
          );
}

export function getAccessorTypeFromOperation(
  operation: Pick<OperationDescriptor, 'isBucketed' | 'dataType' | 'hasArraySupport'> | null,
  dataTypeFallback?: DataType | DatatableColumnType,
  isTextBased?: boolean
) {
  // Use fallback when the operation's dataType differs from the activeData type (and fallback is defined)
  const useFallback = dataTypeFallback != null && operation?.dataType !== dataTypeFallback;
  const dataType = useFallback ? dataTypeFallback : operation?.dataType;
  const hasArraySupport = operation?.hasArraySupport;

  // For text_based datasource: isBucketed is calculated as isNotNumeric(datatype), which may be wrong. Recalculate from actual data.
  // For form_based: trust operation.isBucketed as it's explicitly set by the operation definition.
  const isBucketed =
    useFallback && isTextBased ? !isDataTypeNumeric(dataTypeFallback) : operation?.isBucketed;

  const isNumericTypeFromOperation = Boolean(
    !isBucketed && isDataTypeNumeric(dataType) && !hasArraySupport
  );
  const isBucketableTypeFromOperationType = Boolean(
    isBucketed || (dataType !== 'number' && !hasArraySupport)
  );
  return { isNumeric: isNumericTypeFromOperation, isCategory: isBucketableTypeFromOperationType };
}

/**
 * Analyze the column from the datasource prospective (formal check)
 * to know whether it's a numeric type or not.
 * Optionally accepts a dataTypeFallback from activeData to override schema type
 * when there's a mismatch.
 * Note: to be used for Lens UI only
 */
export function getAccessorType(
  datasource:
    | Pick<DatasourcePublicAPI, 'getOperationForColumnId' | 'isTextBasedLanguage'>
    | undefined,
  accessor: string | undefined,
  dataTypeFallback?: DataType | DatatableColumnType
) {
  // No accessor means it's not a numeric type by default
  if (!accessor || !datasource) {
    return { isNumeric: false, isCategory: false };
  }

  const operation = datasource.getOperationForColumnId(accessor);
  const isTextBased = datasource.isTextBasedLanguage();

  return getAccessorTypeFromOperation(operation, dataTypeFallback, isTextBased);
}

/**
 * Bucketed numerical columns should be treated as categorical
 * Note: to be used within expression renderer scope only
 */
export function shouldColorByTerms(
  dataType?: DataType | DatatableColumnType,
  isBucketed?: boolean
) {
  return isBucketed || dataType !== 'number';
}

export function getContrastColor(
  color: string,
  isDarkTheme: boolean,
  darkTextProp: 'euiColorTextInk' | 'euiTextColor' = 'euiColorTextInk',
  lightTextProp: 'euiColorTextGhost' | 'euiTextColor' = 'euiColorTextGhost'
) {
  // when in light theme both text color and textInk are dark and the choice
  // may depends on the specific context.
  const darkColor = isDarkTheme ? euiDarkVars.euiColorTextInk : euiLightVars[darkTextProp];
  // Same thing for light color in dark theme
  const lightColor = isDarkTheme ? euiDarkVars[lightTextProp] : euiLightVars.euiColorTextGhost;
  const backgroundColor = isDarkTheme
    ? euiDarkVars.euiPageBackgroundColor
    : euiLightVars.euiPageBackgroundColor;
  const finalColor =
    chroma(color).alpha() < 1 ? chroma.blend(backgroundColor, color, 'overlay') : chroma(color);
  return isColorDark(...finalColor.rgb()) ? lightColor : darkColor;
}

export function getNumericValue(rowValue?: unknown) {
  return typeof rowValue === 'number' ? rowValue : undefined;
}

export function applyPaletteParams<T extends PaletteOutput<CustomPaletteParams>>(
  palettes: PaletteRegistry,
  activePalette: T,
  dataBounds: DataBounds
) {
  // make a copy of it as they have to be manipulated later on
  const displayStops = getPaletteStops(palettes, activePalette?.params || {}, {
    dataBounds,
    defaultPaletteName: activePalette?.name,
  });

  if (activePalette?.params?.reverse && activePalette?.params?.name !== CUSTOM_PALETTE) {
    return reversePalette(displayStops);
  }
  return displayStops;
}

export const findMinMaxByColumnId = (columnIds: string[], table: Datatable | undefined) => {
  const minMaxMap = new Map<string, DataBounds>();

  if (table != null) {
    for (const columnId of columnIds) {
      const originalId = getOriginalId(columnId);
      const minMax = minMaxMap.get(originalId) ?? {
        max: Number.NEGATIVE_INFINITY,
        min: Number.POSITIVE_INFINITY,
      };
      table.rows.forEach((row) => {
        const rowValue = row[columnId];
        const numericValue = getNumericValue(rowValue);
        if (numericValue != null) {
          if (minMax.min > numericValue) {
            minMax.min = numericValue;
          }
          if (minMax.max < numericValue) {
            minMax.max = numericValue;
          }
        }
      });

      // what happens when there's no data in the table? Fallback to a percent range
      if (minMax.max === Number.NEGATIVE_INFINITY) {
        minMaxMap.set(originalId, getFallbackDataBounds());
      } else {
        minMaxMap.set(originalId, minMax);
      }
    }
  }
  return minMaxMap;
};
