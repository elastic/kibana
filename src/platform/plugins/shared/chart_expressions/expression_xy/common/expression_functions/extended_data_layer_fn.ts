/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ExpressionValueVisDimension } from '@kbn/chart-expressions-common';
import { validateAccessor } from '@kbn/chart-expressions-common';
import type { ExtendedDataLayerArgs, ExtendedDataLayerFn } from '../types';
import { EXTENDED_DATA_LAYER, LayerTypes, XScaleTypes } from '../constants';
import { getAccessors, normalizeTable, getShowLines } from '../helpers';
import {
  validateLinesVisibilityForChartType,
  validateLineWidthForChartType,
  validateMarkSizeForChartType,
  validatePointsRadiusForChartType,
  validateShowPointsForChartType,
} from './validate';

export const extendedDataLayerFn: ExtendedDataLayerFn['fn'] = async (data, args, context) => {
  const table = data;
  const accessors = getAccessors<string | ExpressionValueVisDimension, ExtendedDataLayerArgs>(
    args,
    table
  );

  validateAccessor(accessors.xAccessor, table.columns);
  accessors.splitAccessors?.forEach((accessor) => validateAccessor(accessor, table.columns));
  accessors.accessors.forEach((accessor) => validateAccessor(accessor, table.columns));
  validateMarkSizeForChartType(args.markSizeAccessor, args.seriesType);
  validateAccessor(args.markSizeAccessor, table.columns);
  validateLineWidthForChartType(args.lineWidth, args.seriesType);
  validateShowPointsForChartType(args.showPoints, args.seriesType);
  validatePointsRadiusForChartType(args.pointsRadius, args.seriesType);
  validateLinesVisibilityForChartType(args.showLines, args.seriesType);

  const normalizedTable = normalizeTable(table, accessors.xAccessor);

  const showLines = getShowLines(args);

  const xColumn = table.columns.find((column) => column.id === accessors.xAccessor);
  const xScaleType = xColumn?.meta.type === 'date' ? XScaleTypes.TIME : args.xScaleType;

  const isNumericBucket =
    xScaleType === XScaleTypes.LINEAR && xColumn?.meta.esMeta?.bucket !== undefined;

  return {
    type: EXTENDED_DATA_LAYER,
    ...args,
    xScaleType,
    isHistogram: xScaleType === XScaleTypes.TIME || isNumericBucket || args.isHistogram,
    layerType: LayerTypes.DATA,
    ...accessors,
    table: normalizedTable,
    showLines,
  };
};
