/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  FormBasedLayer,
  LensPartitionLayerState,
  LensPartitionVisualizationState,
  TextBasedLayer,
} from '@kbn/lens-common';
import {
  LENS_LAYER_TYPES,
  PARTITION_EMPTY_SIZE_RADIUS,
  type NumberDisplayType,
  type TypedLensSerializedState,
} from '@kbn/lens-common';
import type { SavedObjectReference } from '@kbn/core/server';
import type { PaletteOutput } from '@kbn/coloring';
import type { $Values } from 'utility-types';
import { LENS_ITEM_LATEST_VERSION } from '@kbn/lens-common/content_management/constants';
import { DatasourceUnsupportedError } from '../../errors';
import type {
  PartitionConfig,
  PartitionConfigESQL,
  PartitionConfigNoESQL,
} from '../../schema/charts/partition';
import { type LensAttributes } from '../../types';
import type { DataSourceStateLayer } from '../utils';
import {
  buildDataSourceStateESQL,
  buildDataSourceStateNoESQL,
  buildDatasourceStates,
  generateApiLayer,
  generateLayer,
  isFormBasedLayer,
  isTextBasedLayer,
  nonNullable,
  operationFromColumn,
} from '../utils';
import {
  getDatasourceLayers,
  getDataViewsMetadata,
  getLegendTruncateAfterLines,
  getReversibleMappings,
  getSharedChartAPIToLensState,
  getSharedChartLensStateToAPI,
  processMetricColumnsWithReferences,
  stripUndefined,
} from './utils';
import { legendSizeCompat } from './legend_sizes';
import { addLayerColumn, groupIsNotCollapsed, isEsqlTableTypeDataSource } from '../../utils';
import { fromMetricAPItoLensState } from '../columns/metric';
import { fromBucketLensApiToLensState } from '../columns/buckets';
import { DEFAULT_LAYER_ID } from '../../constants';
import type { PieConfig } from '../../schema/charts/pie';
import type { WaffleConfig } from '../../schema/charts/waffle';
import type { MosaicConfig } from '../../schema/charts/mosaic';
import type { TreemapConfig } from '../../schema/charts/treemap';
import type { StaticColorType } from '../../schema/color';
import type { CollapseBySchema } from '../../schema/shared';
import { getValueApiColumn, getValueColumn } from '../columns/esql_column';
import {
  AUTO_COLOR,
  DEFAULT_CATEGORICAL_COLOR_MAPPING,
  fromColorMappingAPIToLensState,
  fromColorMappingLensStateToAPI,
  fromStaticColorLensStateToAPI,
  isLegacyColorPalette,
} from '../coloring';

type PieStyling = NonNullable<NonNullable<NonNullable<PieConfig['styling']>>>;
type PartitionStyling = NonNullable<
  NonNullable<NonNullable<NonNullable<PartitionConfig>['styling']>>
>;
type PartitionLens = Extract<
  TypedLensSerializedState['attributes'],
  { visualizationType: 'lnsPie' }
>;
type PartitionLensState = Omit<PartitionLens['state'], 'filters' | 'query'>;

type PartitionLensWithoutQueryAndFilters = Omit<PartitionLens, 'state'> & {
  state: PartitionLensState;
};

const ACCESSOR = 'partition_value_accessor';

export type AccessorType = 'group_by' | 'metric' | 'metric_ref' | 'group_breakdown_by';
export function getAccessorName(type: AccessorType, index: number) {
  return `${ACCESSOR}_${type}_${index}`;
}

function isAPIPartitionLayer(layer: unknown): layer is PartitionConfig {
  return (
    typeof layer === 'object' &&
    layer !== null &&
    'type' in layer &&
    typeof layer.type === 'string' &&
    ['pie', 'waffle', 'treemap', 'mosaic'].includes(layer.type)
  );
}

function isESQLPartitionLayer(layer: PartitionConfig): layer is PartitionConfigESQL {
  return isEsqlTableTypeDataSource(layer.data_source);
}

function isAPIPieChartLayer(layer: PartitionConfig): layer is PieConfig {
  return layer.type === 'pie';
}

function isAPIWaffleChartLayer(layer: PartitionConfig): layer is WaffleConfig {
  return layer.type === 'waffle';
}

function isAPIMosaicChartLayer(layer: PartitionConfig): layer is MosaicConfig {
  return layer.type === 'mosaic';
}

function getPartitionMetricsAsArray(config: PartitionConfig) {
  if (isAPIMosaicChartLayer(config)) {
    return [config.metric];
  }
  return config.metrics;
}

function isAPITreemapChartLayer(layer: PartitionConfig): layer is TreemapConfig {
  return layer.type === 'treemap';
}

function buildFormBasedPartitionLayer(layer: unknown) {
  if (!isAPIPartitionLayer(layer) || isESQLPartitionLayer(layer)) {
    return {};
  }
  const datasource = generateLayer(DEFAULT_LAYER_ID, layer);
  const newLayer = datasource[DEFAULT_LAYER_ID];

  const dslMetricsArray = isAPIMosaicChartLayer(layer) ? [layer.metric] : layer.metrics;
  const { metricColumns, referencesColumns } = processMetricColumnsWithReferences(
    dslMetricsArray.map((metric) => fromMetricAPItoLensState(metric)),
    (index) => getAccessorName('metric', index),
    (index) => getAccessorName('metric_ref', index)
  );
  const bucketColumns =
    layer.group_by
      ?.map((column) => (column ? fromBucketLensApiToLensState(column, metricColumns) : undefined))
      .filter(nonNullable) ?? [];
  for (const [index, col] of Object.entries(bucketColumns)) {
    addLayerColumn(newLayer, getAccessorName('group_by', Number(index)), col);
  }
  if (isAPIMosaicChartLayer(layer) && layer.group_breakdown_by) {
    const secondaryBucketingColumns = layer.group_breakdown_by.map((column) =>
      fromBucketLensApiToLensState(column, metricColumns)
    );
    if (secondaryBucketingColumns.length > 0) {
      for (const [index, col] of Object.entries(secondaryBucketingColumns)) {
        addLayerColumn(newLayer, getAccessorName('group_breakdown_by', Number(index)), col);
      }
    }
  }
  for (const { id, column } of [...metricColumns, ...referencesColumns]) {
    addLayerColumn(newLayer, id, column);
  }

  return newLayer;
}

export function getValueColumns(layer: unknown) {
  if (!isAPIPartitionLayer(layer) || !isESQLPartitionLayer(layer)) {
    return [];
  }

  const esqlMetricsArray = isAPIMosaicChartLayer(layer) ? [layer.metric] : layer.metrics;
  const esqlMetricColumns = esqlMetricsArray.map((metric, index) =>
    getValueColumn(getAccessorName('metric', index), metric, 'number')
  );

  const esqlBucketColumns =
    layer.group_by?.map((bucket, index) =>
      getValueColumn(getAccessorName('group_by', index), bucket)
    ) ?? [];
  if (isAPIMosaicChartLayer(layer) && layer.group_breakdown_by) {
    layer.group_breakdown_by.forEach((bucket, index) => {
      esqlBucketColumns.push(getValueColumn(getAccessorName('group_breakdown_by', index), bucket));
    });
  }
  return esqlMetricColumns.concat(esqlBucketColumns);
}

function convertAPINumberDisplayOption(option: PartitionStyling['values']): {
  numberDisplay: NumberDisplayType;
  percentDecimals?: number;
} {
  const decimals =
    option?.percent_decimals != null ? { percentDecimals: option.percent_decimals } : {};
  if (option?.visible === false) {
    return { numberDisplay: 'hidden', ...decimals };
  }
  if (option?.mode === 'percentage') {
    return { numberDisplay: 'percent', ...decimals };
  }
  if (option?.mode === 'absolute') {
    return { numberDisplay: 'value', ...decimals };
  }
  if (option != null) {
    return { numberDisplay: 'percent', ...decimals };
  }
  return { numberDisplay: 'percent', ...decimals };
}

function convertAPICategoryDisplayOption(
  option: PieStyling['labels']
): PartitionLens['state']['visualization']['layers'][0]['categoryDisplay'] {
  if (option?.visible === false) {
    return 'hide';
  }
  if (option?.position === 'inside') {
    return 'inside';
  }
  return 'default';
}

function convertAPILegendDisplayOption(
  option: PartitionConfig
): Pick<
  PartitionLens['state']['visualization']['layers'][0],
  | 'legendDisplay'
  | 'nestedLegend'
  | 'legendMaxLines'
  | 'legendSize'
  | 'truncateLegend'
  | 'legendPosition'
> {
  const legend = option?.legend;
  const legendOptions = legend
    ? stripUndefined({
        nestedLegend: 'nested' in legend ? legend?.nested : undefined,
        legendSize: legendSizeCompat.toState(legend?.size),
        legendMaxLines: legend.truncate_after_lines,
        truncateLegend: Boolean(legend?.truncate_after_lines),
        legendPosition: legend.position,
      })
    : {};
  if (legend?.visibility === 'auto' || legend?.visibility == null) {
    return { legendDisplay: 'default', ...legendOptions };
  }
  return { legendDisplay: legend?.visibility === 'visible' ? 'show' : 'hide', ...legendOptions };
}

/**
 * Waffle is the only partition chart that supports showing/hiding metric values in the legend.
 * Internally, Lens uses `legendStats` (empty array = hidden, ['value'] = shown).
 * The API schema represents this as `legend.values: ['absolute']` (shown) or omitted (hidden).
 */
function convertWaffleLegendValuesToState(
  values: NonNullable<WaffleConfig['legend']>['values']
): LensPartitionLayerState['legendStats'] {
  if (values?.includes('absolute')) {
    return ['value'];
  }
  return [];
}

/**
 * Converts internal `legendStats` back to the API `legend.values` field for waffle charts.
 * When `legendStats` is undefined (legacy saved objects), values are shown by default
 * (matching the rendering behavior in `getLegendStats`), so we emit `['absolute']`.
 */
function convertLegendStatsToWaffleAPIValues(
  legendStats: LensPartitionLayerState['legendStats']
): NonNullable<WaffleConfig['legend']>['values'] {
  if (legendStats === undefined || legendStats.includes('value')) {
    return ['absolute'];
  }
  return undefined;
}

function convertAPIStaticColorToLensState(
  config: PartitionConfig
): Pick<LensPartitionLayerState, 'colorsByDimension'> {
  // Mosaic metrics have no color. Other charts ignore the static metric color while a group is
  // active (not collapsed), so it is not stored, mirroring `fromLensStateToAPIMetrics`.
  if (isAPIMosaicChartLayer(config) || config.group_by?.some(groupIsNotCollapsed)) {
    return {};
  }

  // Key colorsByDimension by the metric's position in `config.metrics`
  const colorsByDimension = Object.fromEntries(
    config.metrics.flatMap((metric, index) => {
      if (!hasStaticColorAssignment(metric)) {
        return [];
      }
      return [[getAccessorName('metric', index), metric.color.color]];
    })
  );
  return Object.keys(colorsByDimension).length > 0 ? { colorsByDimension } : {};
}

function convertCollapseAPItoCollapseFns<P extends 'group_by' | 'group_breakdown_by'>(
  config: Partial<Record<P, { collapse_by?: CollapseBySchema }[]>>,
  prop: P
): Array<[string, CollapseBySchema]> {
  // Key by the group's position in the request, as the group columns are, not by its position
  // among the collapsed groups.
  return (config[prop] ?? []).flatMap(({ collapse_by }, index) =>
    collapse_by != null ? [[getAccessorName(prop, index), collapse_by]] : []
  );
}

function computeSharedPartitionLayerState(config: PartitionConfig) {
  // Only the first non-collapsed group is colored, as in `fromLensStateToAPIGroups`.
  const coloredGroup = config.group_by?.find(groupIsNotCollapsed);
  const groupColouring = coloredGroup
    ? (coloredGroup.color ?? DEFAULT_CATEGORICAL_COLOR_MAPPING)
    : undefined;
  const hasColorMapping = groupColouring != null && !('type' in groupColouring);
  const collapseFns = Object.fromEntries(
    convertCollapseAPItoCollapseFns(config, 'group_by').concat(
      isAPIMosaicChartLayer(config)
        ? convertCollapseAPItoCollapseFns(config, 'group_breakdown_by')
        : []
    )
  );

  return {
    layerId: DEFAULT_LAYER_ID,
    layerType: LENS_LAYER_TYPES.DATA,
    ...convertAPINumberDisplayOption(config.styling?.values),
    ...convertAPILegendDisplayOption(config),
    ...convertAPIStaticColorToLensState(config),
    ...(Object.keys(collapseFns).length > 0 ? { collapseFns } : {}),
    ...(hasColorMapping ? { colorMapping: fromColorMappingAPIToLensState(groupColouring) } : {}),
  };
}

const donutHoleSizeCompat = getReversibleMappings<
  NonNullable<PieStyling['donut_hole']>,
  $Values<typeof PARTITION_EMPTY_SIZE_RADIUS>
>([
  ['s', PARTITION_EMPTY_SIZE_RADIUS.SMALL],
  ['m', PARTITION_EMPTY_SIZE_RADIUS.MEDIUM],
  ['l', PARTITION_EMPTY_SIZE_RADIUS.LARGE],
]);

function getEmptySizeRatioFromDonutHoleOption(
  option: PieStyling['donut_hole']
): { emptySizeRatio: number } | {} {
  if (!option || option === 'none') {
    return {};
  }
  return { emptySizeRatio: donutHoleSizeCompat.toState(option) };
}

type PartitionMetricItem =
  | Exclude<PartitionConfig, MosaicConfig>['metrics'][number]
  | MosaicConfig['metric'];

function hasStaticColorAssignment<T extends PartitionMetricItem>(
  metric: T
): metric is T & { color: StaticColorType } {
  return 'color' in metric && metric.color != null && metric.color.type === 'static';
}

function shouldAllowMultipleMetrics(config: PartitionConfig): boolean {
  const metricsArray = getPartitionMetricsAsArray(config);
  return (
    metricsArray.length > 1 ||
    (metricsArray.some(hasStaticColorAssignment) &&
      (config.group_by?.filter(groupIsNotCollapsed).length ?? 0) > 1)
  );
}

function buildVisualizationState(
  config: PartitionConfig
): PartitionLensWithoutQueryAndFilters['state']['visualization'] {
  const metrics = getPartitionMetricsAsArray(config).map((_, index) =>
    getAccessorName('metric', index)
  );
  const primaryGroups = (config.group_by ?? []).map((_, index) =>
    getAccessorName('group_by', index)
  );

  const { colorMapping, ...sharedState } = computeSharedPartitionLayerState(config);
  const isLegacyColor = isLegacyColorPalette(colorMapping);

  if (isAPIPieChartLayer(config)) {
    const pieLensShape =
      config.styling?.donut_hole != null && config.styling.donut_hole !== 'none' ? 'donut' : 'pie';
    return {
      shape: pieLensShape,
      ...(isLegacyColor && { ...colorMapping }), // legacy colors are included outside of the layer
      layers: [
        {
          metrics,
          primaryGroups,
          allowMultipleMetrics: shouldAllowMultipleMetrics(config),
          ...sharedState,
          ...(!isLegacyColor && { ...colorMapping }), // modern colors are included at the layer level
          categoryDisplay: convertAPICategoryDisplayOption(config.styling?.labels),
          ...getEmptySizeRatioFromDonutHoleOption(config.styling?.donut_hole),
        },
      ],
    };
  }

  if (isAPITreemapChartLayer(config)) {
    return {
      shape: config.type,
      ...(isLegacyColor && { ...colorMapping }),
      layers: [
        {
          metrics,
          primaryGroups,
          allowMultipleMetrics: shouldAllowMultipleMetrics(config),
          ...sharedState,
          ...(!isLegacyColor && { ...colorMapping }),
          categoryDisplay: config.styling?.labels?.visible === false ? 'hide' : 'default',
        },
      ],
    };
  }

  if (isAPIWaffleChartLayer(config)) {
    return {
      shape: config.type,
      ...(isLegacyColor && { ...colorMapping }),
      layers: [
        {
          metrics,
          primaryGroups,
          allowMultipleMetrics: shouldAllowMultipleMetrics(config),
          ...sharedState,
          ...(!isLegacyColor && { ...colorMapping }),
          categoryDisplay: 'default',
          legendStats: convertWaffleLegendValuesToState(config.legend?.values),
        },
      ],
    };
  }

  if (isAPIMosaicChartLayer(config)) {
    const secondaryGroups = config.group_breakdown_by?.map((_, index) =>
      getAccessorName('group_breakdown_by', index)
    );
    return {
      shape: config.type,
      ...(isLegacyColor && { ...colorMapping }),
      layers: [
        {
          metrics,
          primaryGroups,
          ...(secondaryGroups?.length ? { secondaryGroups } : {}),
          // there's no multiple metrics support in mosaic charts
          allowMultipleMetrics: false,
          ...sharedState,
          ...(!isLegacyColor && { ...colorMapping }),
          categoryDisplay: 'default',
        },
      ],
    };
  }
  throw new Error('Unsupported partition chart type');
}

export function fromAPItoLensState(config: PartitionConfig): PartitionLensWithoutQueryAndFilters {
  const { layers, usedDataviews } = buildDatasourceStates(
    config,
    buildFormBasedPartitionLayer,
    getValueColumns
  );

  const { adHocDataViews, internalReferences, references } = getDataViewsMetadata(usedDataviews);

  const visualizationState = buildVisualizationState(config);

  return {
    visualizationType: 'lnsPie',
    ...getSharedChartAPIToLensState(config),
    state: {
      datasourceStates: layers,
      ...(internalReferences.length ? { internalReferences } : {}),
      visualization: visualizationState,
      adHocDataViews,
    },
    references,
    version: LENS_ITEM_LATEST_VERSION,
  };
}

export function fromLensStateToAPI(config: LensAttributes): PartitionConfig {
  const { state } = config;
  const visualizationState = state.visualization as LensPartitionVisualizationState;
  const layers = getDatasourceLayers(state);
  const layer = layers[visualizationState.layers[0].layerId];

  return {
    ...getSharedChartLensStateToAPI(config),
    ...buildVisualizationAPI(
      visualizationState,
      layer,
      config.state.adHocDataViews ?? {},
      config.references,
      config.state.internalReferences ?? []
    ),
  };
}

function fromLensStateToSharedPartitionAPI(
  visualization: PartitionLens['state']['visualization']
): Pick<PartitionConfig, 'legend'> | undefined {
  const layerState = visualization.layers[0];
  const legend = stripUndefined({
    visibility:
      layerState.legendDisplay === 'default'
        ? 'auto'
        : layerState.legendDisplay === 'show'
          ? 'visible'
          : layerState.legendDisplay === 'hide'
            ? 'hidden'
            : undefined,
    truncate_after_lines: getLegendTruncateAfterLines(layerState),
    nested: isStateWaffleChart(visualization) ? undefined : layerState.nestedLegend,
    size: legendSizeCompat.toAPI(layerState.legendSize),
    position: layerState.legendPosition,
    values: isStateWaffleChart(visualization)
      ? convertLegendStatsToWaffleAPIValues(layerState.legendStats)
      : undefined,
  });

  return stripUndefined({
    legend: Object.keys(legend).length > 0 ? legend : undefined,
  });
}

function fromLensStateToAPIDataset(
  visualization: LensPartitionVisualizationState,
  layer: DataSourceStateLayer,
  adHocDataViews: Record<string, unknown>,
  references: SavedObjectReference[],
  adhocReferences: SavedObjectReference[]
): Pick<PartitionConfig, 'data_source'> {
  const layerId = visualization.layers[0].layerId;

  if (layer) {
    if (isTextBasedLayer(layer)) {
      return { data_source: buildDataSourceStateESQL(layer) as PartitionConfigESQL['data_source'] };
    }
    if (isFormBasedLayer(layer)) {
      return {
        data_source: buildDataSourceStateNoESQL(
          layer,
          layerId,
          adHocDataViews,
          references,
          adhocReferences
        ) as PartitionConfig['data_source'],
      };
    }
  }

  throw Error('Dataset type not supported yet');
}

function fromLensStateToAPIMetrics(
  visualization: LensPartitionVisualizationState,
  layer: DataSourceStateLayer
): PartitionMetricItem[] {
  const vizLayer = visualization.layers[0];
  const hasActiveGroupBy = getGroups(vizLayer).some((id) => !vizLayer.collapseFns?.[id]);
  const staticColouring = vizLayer.colorsByDimension;
  // Mosaic metrics do not carry color in the API schema -> color is only owned by the breakdown dimensions
  const supportsMetricColor = !isStateMosaicChart(visualization);
  const colorForMetric = (id: string) =>
    !supportsMetricColor || hasActiveGroupBy
      ? undefined
      : (fromStaticColorLensStateToAPI(staticColouring?.[id]) ?? AUTO_COLOR);

  if (isTextBasedLayer(layer)) {
    return getMetrics(vizLayer).map(
      (id) =>
        stripUndefined({
          ...getValueApiColumn(id, layer),
          color: colorForMetric(id),
        }) as PartitionMetricItem
    );
  }

  if (!isFormBasedLayer(layer)) {
    throw new DatasourceUnsupportedError();
  }
  return getMetrics(vizLayer).map(
    (id) =>
      stripUndefined({
        ...operationFromColumn(id, layer),
        color: colorForMetric(id),
      }) as PartitionMetricItem
  );
}

// Some integration SOs can have duplicates due to incorrect manual tweaks
function getUniqueIds(array: string[]): string[] {
  return Array.from(new Set(array));
}

// Helper function to overcome the failure of partition chart migrations (found in integration data_source)
export function getGroups(vizLayer: LensPartitionVisualizationState['layers'][0]): string[] {
  if ('groups' in vizLayer && Array.isArray(vizLayer.groups)) {
    return getUniqueIds(vizLayer.groups);
  }
  return getUniqueIds(vizLayer.primaryGroups ?? []);
}

// Helper function to overcome the failure of partition chart migrations (found in integration data_source)
export function getMetrics(vizLayer: LensPartitionVisualizationState['layers'][0]): string[] {
  if ('metric' in vizLayer && typeof vizLayer.metric === 'string') {
    return [vizLayer.metric];
  }
  return getUniqueIds(vizLayer.metrics);
}

function convertLensStateToAPIGrouping(
  vizLayer: LensPartitionLayerState,
  layer: DataSourceStateLayer,
  groupByAccessors: string[],
  groupIndexForColorMapping: number,
  legacyPalette?: PaletteOutput
) {
  const colorMapping =
    fromColorMappingLensStateToAPI(vizLayer.colorMapping, legacyPalette) ??
    DEFAULT_CATEGORICAL_COLOR_MAPPING;
  if (isTextBasedLayer(layer)) {
    return groupByAccessors.map(
      (id, index) =>
        stripUndefined({
          ...getValueApiColumn(id, layer),
          color: index === groupIndexForColorMapping ? colorMapping : undefined,
          collapse_by: vizLayer.collapseFns?.[id] || undefined, // handle gracefully empty strings
        }) as NonNullable<
          Extract<PartitionConfigESQL, 'group_breakdown_by'>['group_breakdown_by']
        >[0]
    );
  }
  if (isFormBasedLayer(layer)) {
    return groupByAccessors.map(
      (id, index) =>
        stripUndefined({
          ...operationFromColumn(id, layer),
          color: index === groupIndexForColorMapping ? colorMapping : undefined,
          collapse_by: vizLayer.collapseFns?.[id] || undefined, // handle gracefully empty strings
        }) as NonNullable<
          Extract<PartitionConfigNoESQL, 'group_breakdown_by'>['group_breakdown_by']
        >[0]
    );
  }
}

function fromLensStateToAPIGroups(
  visualization: LensPartitionVisualizationState,
  layer: DataSourceStateLayer
): PartitionConfig['group_by'] {
  const vizLayer = visualization.layers[0];

  const groupByAccessors = getGroups(vizLayer);
  const groupIndexForColorMapping = groupByAccessors.findIndex((id) => !vizLayer.collapseFns?.[id]);
  const groups = convertLensStateToAPIGrouping(
    vizLayer,
    layer,
    groupByAccessors,
    groupIndexForColorMapping,
    visualization.palette
  );
  return groups?.length ? groups : undefined;
}

function fromLensStateToAPISecondaryGroups(
  visualization: LensPartitionVisualizationState,
  layer: DataSourceStateLayer
): Extract<PartitionConfig, 'group_breakdown_by'> | {} {
  if (!isStateMosaicChart(visualization)) {
    return {};
  }
  const vizLayer = visualization.layers[0];

  const groupByAccessors = vizLayer.secondaryGroups
    ? getUniqueIds(vizLayer.secondaryGroups)
    : undefined;

  return groupByAccessors?.length
    ? { group_breakdown_by: convertLensStateToAPIGrouping(vizLayer, layer, groupByAccessors, -1) }
    : {};
}

function isStatePieChart(
  visualization: LensPartitionVisualizationState
): visualization is LensPartitionVisualizationState & {
  shape: 'pie' | 'donut';
} {
  return visualization.shape === 'pie' || visualization.shape === 'donut';
}

function isStateTreemapChart(
  visualization: LensPartitionVisualizationState
): visualization is LensPartitionVisualizationState & {
  shape: 'treemap';
} {
  return visualization.shape === 'treemap';
}

function isStateMosaicChart(
  visualization: LensPartitionVisualizationState
): visualization is LensPartitionVisualizationState & {
  shape: 'mosaic';
} {
  return visualization.shape === 'mosaic';
}

function isStateWaffleChart(
  visualization: LensPartitionVisualizationState
): visualization is LensPartitionVisualizationState & {
  shape: 'waffle';
} {
  return visualization.shape === 'waffle';
}

function convertStateCategoryDisplayOption(
  categoryDisplay: LensPartitionVisualizationState['layers'][0]['categoryDisplay']
): PieStyling['labels'] {
  if (categoryDisplay === 'default') {
    return { visible: true, position: 'outside' };
  }
  if (categoryDisplay === 'hide') {
    return { visible: false };
  }
  if (categoryDisplay === 'inside') {
    return { visible: true, position: 'inside' };
  }
  return undefined;
}

export function getDonutHoleSize(
  partitionShape: LensPartitionVisualizationState['shape'],
  donutHoleSize?: number
): PieStyling['donut_hole'] {
  // runtime renders a pie chart when emptySizeRatio is 0
  if (partitionShape !== 'donut' || donutHoleSize === 0) {
    return undefined;
  }
  // runtime renders `shape: 'donut'` with a small donut hole when `emptySizeRatio` is undefined -> default to SMALL
  return donutHoleSizeCompat.toAPI(donutHoleSize) ?? 's';
}

function fromLensStateToChartSpecificStylingAPI(
  visualization: LensPartitionVisualizationState
): PartitionStyling {
  const layerState = visualization.layers[0];
  const valueDisplay = stripUndefined({
    visible: layerState.numberDisplay !== 'hidden',
    mode:
      layerState.numberDisplay === 'percent'
        ? ('percentage' as const)
        : layerState.numberDisplay === 'value'
          ? ('absolute' as const)
          : undefined,
    percent_decimals: layerState.percentDecimals,
  });
  const values = Object.keys(valueDisplay).length > 0 ? valueDisplay : undefined;

  const vizLayer = visualization.layers[0];
  // Pie chart has the label_position and donut_hole options
  if (isStatePieChart(visualization)) {
    return stripUndefined({
      donut_hole: getDonutHoleSize(visualization.shape, vizLayer.emptySizeRatio),
      labels: convertStateCategoryDisplayOption(vizLayer.categoryDisplay),
      values,
    });
  }

  if (isStateTreemapChart(visualization)) {
    const labels = convertStateCategoryDisplayOption(vizLayer.categoryDisplay);
    return stripUndefined({
      labels: labels?.position === 'outside' ? undefined : labels,
      values,
    });
  }

  return stripUndefined({ values });
}

function buildVisualizationAPI(
  visualization: LensPartitionVisualizationState,
  layer: Omit<FormBasedLayer, 'indexPatternId'> | TextBasedLayer,
  adHocDataViews: Record<string, unknown>,
  references: SavedObjectReference[],
  adhocReferences: SavedObjectReference[]
): PartitionConfig {
  const metricsArray = fromLensStateToAPIMetrics(visualization, layer);
  const metricsField = isStateMosaicChart(visualization)
    ? { metric: metricsArray[0] }
    : { metrics: metricsArray };
  return stripUndefined({
    type: isStatePieChart(visualization) ? 'pie' : visualization.shape,
    ...generateApiLayer(layer),
    ...metricsField,
    group_by: fromLensStateToAPIGroups(visualization, layer),
    ...fromLensStateToAPISecondaryGroups(visualization, layer),
    ...fromLensStateToAPIDataset(visualization, layer, adHocDataViews, references, adhocReferences),
    ...fromLensStateToSharedPartitionAPI(visualization),
    styling: fromLensStateToChartSpecificStylingAPI(visualization),
  }) as PartitionConfig;
}
