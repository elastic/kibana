/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { BarSeriesProps, SeriesColorAccessorFn } from '@elastic/charts';
import {
  AreaSeries,
  BarSeries,
  CurveType,
  LabelOverflowConstraint,
  LineSeries,
} from '@elastic/charts';
import type { FC } from 'react';
import React, { useMemo } from 'react';
import type { PaletteRegistry } from '@kbn/coloring';
import type { FormatFactory } from '@kbn/field-formats-plugin/common';
import { getAccessorByDimension, getColorCategories } from '@kbn/chart-expressions-common';
import type { PersistedState } from '@kbn/visualizations-common';
import type { KbnPalettes } from '@kbn/palettes';
import type {
  CommonXYDataLayerConfig,
  EndValue,
  FittingFunction,
  ValueLabelMode,
  XScaleType,
  PointVisibility,
  AreaFillOption,
} from '../../common';
import { SeriesTypes, ValueLabelModes, AxisModes } from '../../common/constants';
import type {
  GroupsConfiguration,
  DatatablesWithFormatInfo,
  LayersAccessorsTitles,
  LayersFieldFormats,
} from '../helpers';
import {
  getColorAssignments,
  getFitOptions,
  getSeriesProps,
  hasMultipleLayersWithSplits,
} from '../helpers';
import { getColorSeriesAccessorFn } from '../helpers/color/color_mapping_accessor';

interface Props {
  titles?: LayersAccessorsTitles;
  layers: CommonXYDataLayerConfig[];
  formatFactory: FormatFactory;
  chartHasMoreThanOneBarSeries?: boolean;
  yAxesConfiguration: GroupsConfiguration;
  xAxisConfiguration?: GroupsConfiguration[number];
  fittingFunction?: FittingFunction;
  endValue?: EndValue | undefined;
  paletteService: PaletteRegistry;
  palettes: KbnPalettes;
  formattedDatatables: DatatablesWithFormatInfo;
  syncColors: boolean;
  timeZone: string;
  emphasizeFitting?: boolean;
  fillOpacity?: number;
  areaFill?: AreaFillOption;
  minBarHeight: number;
  shouldShowValueLabels?: boolean;
  valueLabels: ValueLabelMode;
  defaultXScaleType: XScaleType;
  fieldFormats: LayersFieldFormats;
  uiState?: PersistedState;
  singleTable?: boolean;
  isDarkMode: boolean;
  pointVisibility?: PointVisibility;
}

export const DataLayers: FC<Props> = ({
  titles = {},
  layers,
  endValue,
  timeZone,
  syncColors,
  valueLabels,
  fillOpacity,
  areaFill,
  minBarHeight,
  formatFactory,
  paletteService,
  palettes,
  fittingFunction,
  emphasizeFitting,
  yAxesConfiguration,
  xAxisConfiguration,
  shouldShowValueLabels,
  formattedDatatables,
  chartHasMoreThanOneBarSeries,
  defaultXScaleType,
  fieldFormats,
  uiState,
  singleTable,
  isDarkMode,
  pointVisibility,
}) => {
  // for singleTable mode we should use y accessors from all layers for creating correct series name and getting color
  const allYAccessors = useMemo(() => layers.flatMap((layer) => layer.accessors), [layers]);
  const colorAssignments = useMemo(() => {
    if (!singleTable) {
      return getColorAssignments(layers, titles, fieldFormats, formattedDatatables);
    }

    const allColumnsToLabel = layers.reduce((acc, layer) => {
      if (layer.columnToLabel) {
        return { ...acc, ...JSON.parse(layer.columnToLabel) };
      }
      return acc;
    }, {});
    const allYTitles = Object.keys(titles).reduce((acc, key) => {
      if (titles[key].yTitles) {
        return { ...acc, ...titles[key].yTitles };
      }
      return acc;
    }, {});
    return getColorAssignments(
      [
        {
          ...layers[0],
          layerId: 'commonLayerId',
          accessors: allYAccessors,
          columnToLabel: JSON.stringify(allColumnsToLabel),
        },
      ],
      { commonLayerId: { ...titles, yTitles: allYTitles } },
      { commonLayerId: fieldFormats[layers[0].layerId] },
      { commonLayerId: formattedDatatables[layers[0].layerId] }
    );
  }, [singleTable, layers, titles, fieldFormats, formattedDatatables, allYAccessors]);
  const mappedColorAccessors = useMemo(() => {
    const accessors = new Map<string, SeriesColorAccessorFn>();
    for (const layer of layers) {
      if (!layer.accessors.length || !layer.colorMapping || !layer.splitAccessors?.length) {
        continue;
      }

      const splitColumnIds = layer.splitAccessors.map((accessor) =>
        getAccessorByDimension(accessor, layer.table.columns)
      );
      accessors.set(
        layer.layerId,
        getColorSeriesAccessorFn(
          JSON.parse(layer.colorMapping),
          formattedDatatables[layer.layerId].invertedRawValueMap,
          palettes,
          isDarkMode,
          { type: 'categories', categories: getColorCategories(layer.table.rows, splitColumnIds) },
          splitColumnIds
        )
      );
    }
    return accessors;
  }, [layers, formattedDatatables, palettes, isDarkMode]);
  const multipleLayersWithSplits = hasMultipleLayersWithSplits(layers);
  return (
    <>
      {layers.flatMap((layer) => {
        const yPercentileAccessors: string[] = [];
        const yAccessors: string[] = [];
        layer.accessors.forEach((accessor) => {
          const columnId = getAccessorByDimension(accessor, layer.table.columns);
          if (columnId.includes('.')) {
            yPercentileAccessors.push(columnId);
          } else {
            yAccessors.push(columnId);
          }
        });
        return (
          yPercentileAccessors.length ? [...yAccessors, yPercentileAccessors] : [...yAccessors]
        ).map((accessor, accessorIndex) => {
          const { seriesType, columnToLabel, layerId } = layer;
          const yColumnId = Array.isArray(accessor) ? accessor[0] : accessor;
          const columnToLabelMap: Record<string, string> = columnToLabel
            ? JSON.parse(columnToLabel)
            : {};

          const formattedDatatableInfo = formattedDatatables[layerId];

          const yAxis = yAxesConfiguration.find((axisConfiguration) =>
            axisConfiguration.series.find((currentSeries) => currentSeries.accessor === yColumnId)
          );

          const isPercentage = yAxis?.mode
            ? yAxis?.mode === AxisModes.PERCENTAGE
            : layer.isPercentage;

          const seriesProps = getSeriesProps({
            layer,
            titles: titles[layer.layerId],
            accessor,
            chartHasMoreThanOneBarSeries,
            colorAssignments,
            mappedColorAccessor: mappedColorAccessors.get(layerId),
            formatFactory,
            columnToLabelMap,
            paletteService,
            formattedDatatableInfo,
            syncColors,
            yAxis,
            xAxis: xAxisConfiguration,
            timeZone,
            emphasizeFitting,
            fillOpacity,
            areaFill,
            defaultXScaleType,
            fieldFormats,
            uiState,
            allYAccessors,
            singleTable,
            multipleLayersWithSplits,
            pointVisibility,
          });

          const index = `${layer.layerId}-${accessorIndex}`;

          const curve = layer.curveType ? CurveType[layer.curveType] : undefined;

          switch (seriesType) {
            case SeriesTypes.LINE:
              return (
                <LineSeries
                  key={index}
                  {...seriesProps}
                  fit={getFitOptions(fittingFunction, endValue)}
                  curve={curve}
                />
              );
            case SeriesTypes.BAR:
              const valueLabelsSettings: Pick<BarSeriesProps, 'displayValueSettings'> = {
                displayValueSettings: {
                  // This format double fixes two issues in elastic-chart
                  // * when rotating the chart, the formatter is not correctly picked
                  // * in some scenarios value labels are not strings, and this breaks the elastic-chart lib
                  valueFormatter: (d: unknown) => yAxis?.formatter?.convertToText(d) || '',
                  showValueLabel: shouldShowValueLabels && valueLabels !== ValueLabelModes.HIDE,
                  isAlternatingValueLabel: false,
                  overflowConstraints: [
                    LabelOverflowConstraint.ChartEdges,
                    LabelOverflowConstraint.BarGeometry,
                  ],
                },
              };
              return (
                <BarSeries
                  key={index}
                  {...seriesProps}
                  {...valueLabelsSettings}
                  minBarHeight={minBarHeight}
                />
              );
            case SeriesTypes.AREA:
              return (
                <AreaSeries
                  key={index}
                  {...seriesProps}
                  fit={isPercentage ? 'zero' : getFitOptions(fittingFunction, endValue)}
                  curve={curve}
                />
              );
          }
        });
      })}
    </>
  );
};
