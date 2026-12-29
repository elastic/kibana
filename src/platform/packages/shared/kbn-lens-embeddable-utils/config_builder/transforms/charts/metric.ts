/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  LENS_METRIC_BREAKDOWN_DEFAULT_MAX_COLUMNS,
  buildTrendlineQueryWithMetricFieldMap,
  queryHasTsSourceCommand,
  LENS_METRIC_DEFAULT_COLOR_STEPS,
  type FormBasedPersistedState,
  type MetricVisualizationState,
  type PersistedIndexPatternLayer,
  type TextBasedLayer,
  type TypedLensSerializedState,
} from '@kbn/lens-common';
import type { SavedObjectReference } from '@kbn/core/types';
import type { KbnPaletteId } from '@kbn/palettes';
import type { DataViewSpec } from '@kbn/data-views-plugin/common';
import type { VisIconType } from '@kbn/chart-icons';
import type { TextBasedLayerColumn } from '@kbn/lens-common';
import { LENS_ITEM_LATEST_VERSION } from '@kbn/lens-common/content_management/constants';
import { DatasourceUnsupportedError } from '../../errors';
import type { DeepWriteable, LensAttributes } from '../../types';
import {
  DEFAULT_PRIMARY_POSITION,
  DEFAULT_PRIMARY_LABELS_ALIGNMENT,
  DEFAULT_PRIMARY_VALUE_ALIGNMENT,
  DEFAULT_PRIMARY_ICON_ALIGNMENT,
  DEFAULT_DENSITY,
  DEFAULT_SECONDARY_LABEL_VISIBLE,
  DEFAULT_SECONDARY_LABEL_PLACEMENT,
  DEFAULT_SECONDARY_VALUE_ALIGNMENT,
  DEFAULT_SECONDARY_COMPARE_TO_PALETTE,
  SECONDARY_COMPARE_PALETTES,
} from './metric/defaults';
import { DEFAULT_LAYER_ID } from '../../constants';
import { LENS_DEFAULT_TIME_FIELD } from '../constants';
import {
  addLayerColumn,
  buildDataSourceState,
  buildDatasourceStates,
  buildReferences,
  generateAdHocDataViewId,
  generateApiLayer,
  getAdhocDataviews,
  getDataSourceIndex,
  isTextBasedLayer,
  nonNullable,
  operationFromColumn,
} from '../utils';
import { fromBucketLensApiToLensState } from '../columns/buckets';
import { fromDateHistogramLensApiToLensState } from '../columns/date_histogram';
import { getValueApiColumn, getValueColumn } from '../columns/esql_column';
import type { MetricConfig } from '../../schema';
import { fromMetricAPItoLensState } from '../columns/metric';
import type { LensApiBucketOperations } from '../../schema/bucket_ops';
import { generateLayer } from '../utils';
import type {
  MetricConfigESQL,
  MetricConfigNoESQL,
  PrimaryMetricType,
  SecondaryMetricType,
} from '../../schema/charts/metric';
import {
  getSharedChartLensStateToAPI,
  getSharedChartAPIToLensState,
  getMetricAccessor,
  getDatasourceLayers,
  getLensStateLayer,
  getReversibleMappings,
  stripUndefined,
} from './utils';
import {
  AUTO_COLOR,
  fromColorByValueAPIToLensState,
  fromColorByValueLensStateToAPI,
  fromStaticColorAPIToLensState,
  fromStaticColorLensStateToAPI,
  getSingleValuePercentColor,
  isColorByValueColor,
  isNoColor,
  NO_COLOR,
} from '../coloring';
import { isAPIColumnOfBucketType, isAPIColumnOfMetricType } from '../columns/utils';

type MetricApiCompareType = Extract<Required<SecondaryMetricType>, { compare: any }>['compare'];

type WritableMetricConfigWithoutDataset = DeepWriteable<Omit<MetricConfig, 'data_source'>>;

const ACCESSOR = 'metric_accessor';
const HISTOGRAM_COLUMN_NAME = 'x_date_histogram';
const TRENDLINE_LAYER_ID = 'layer_0_trendline';
const LEGACY_METRIC_DENSITY = 'compact' as const;

type MetricStyling = NonNullable<MetricConfig['styling']>;
type MetricIconName = NonNullable<NonNullable<MetricStyling['icon']>['name']>;

export const iconCompat = getReversibleMappings<MetricIconName, string>([
  ['alert', 'alert'],
  ['asterisk', 'asterisk'],
  ['bell', 'bell'],
  ['bolt', 'bolt'],
  ['bug', 'bug'],
  ['compute', 'compute'],
  ['editor_comment', 'editorComment'],
  ['flag', 'flag'],
  ['globe', 'globe'],
  ['heart', 'heart'],
  ['map_marker', 'mapMarker'],
  ['pin', 'pin'],
  ['popout', 'popout'],
  ['sort_down', 'sortDown'],
  ['sort_up', 'sortUp'],
  ['star_empty', 'starEmpty'],
  ['tag', 'tag'],
  ['temperature', 'temperature'],
  ['article', 'article'],
  ['branch', 'branch'],
  ['calendar', 'calendar'],
  ['document', 'document'],
  ['documents', 'documents'],
  ['money', 'money'],
  ['payment', 'payment'],
  ['product_agent', 'productAgent'],
  ['server', 'server'],
  ['user', 'user'],
  ['users', 'users'],
] satisfies Array<[MetricIconName, VisIconType]>);

function getAccessorName(type: 'metric' | 'max' | 'breakdown' | 'secondary') {
  return `${ACCESSOR}_${type}`;
}

function getCompareVisualsState(compare: MetricApiCompareType) {
  if (compare.icon && compare.value) {
    return 'both';
  }
  if (compare.icon === true || (compare.icon == null && compare.value === false)) {
    return 'icon';
  }
  if (compare.value === true || (compare.value == null && compare.icon === false)) {
    return 'value';
  }
  return 'both';
}

const REVERSED_SUFFIX = '_reversed';

// Linear-time on purpose: the palette is an unbounded API string, so avoid a backtracking regex.
function getComparePaletteId(palette: string | undefined) {
  if (palette == null) return undefined;
  // Earlier writes could append the suffix more than once.
  let end = palette.length;
  while (end >= REVERSED_SUFFIX.length && palette.endsWith(REVERSED_SUFFIX, end)) {
    end -= REVERSED_SUFFIX.length;
  }
  const base = palette.slice(0, end);
  return SECONDARY_COMPARE_PALETTES.find((name) => name === base);
}

function fromCompareAPIToLensState(compareToConfig: MetricApiCompareType): {
  secondaryTrend: Extract<MetricVisualizationState['secondaryTrend'], { type: 'dynamic' }>;
} {
  const { palette = DEFAULT_SECONDARY_COMPARE_TO_PALETTE } = compareToConfig;
  const paletteId = getComparePaletteId(palette);
  if (!paletteId) {
    throw new Error(`Unsupported metric comparison palette: ${palette}`);
  }
  return {
    secondaryTrend: {
      type: 'dynamic',
      baselineValue:
        compareToConfig.to === 'primary' ? compareToConfig.to : compareToConfig.baseline,
      visuals: getCompareVisualsState(compareToConfig),
      reversed: palette !== paletteId,
      paletteId: paletteId as KbnPaletteId,
    },
  };
}

function isSecondaryMetric(metric: MetricConfig['metrics'][number]): metric is SecondaryMetricType {
  return metric.type === 'secondary';
}

function isPrimaryMetric(metric: MetricConfig['metrics'][number]): metric is PrimaryMetricType {
  return metric.type === 'primary';
}

function getSecondaryNameVisibility(
  label: NonNullable<MetricStyling['secondary']>['label']
): MetricVisualizationState['secondaryNameVisibility'] {
  const isVisible = label?.visible ?? DEFAULT_SECONDARY_LABEL_VISIBLE;
  if (!isVisible) {
    return 'hidden';
  }
  return label?.placement ?? DEFAULT_SECONDARY_LABEL_PLACEMENT;
}

function isSecondaryLabelHidden(visualization: MetricVisualizationState): boolean {
  return visualization.secondaryNameVisibility === 'hidden' || visualization.secondaryLabel === '';
}

function convertStylingToStateFormat(
  styling: MetricStyling | undefined,
  hasSecondary: boolean
): Partial<MetricVisualizationState> {
  if (!styling) {
    return {
      density: DEFAULT_DENSITY,
      ...(hasSecondary
        ? {
            secondaryNameVisibility: getSecondaryNameVisibility(undefined),
          }
        : {}),
    };
  }
  const primaryStyling = styling.primary;
  const secondaryStyling = styling.secondary;

  return stripUndefined({
    density: styling.density ?? DEFAULT_DENSITY,
    valueFontMode:
      primaryStyling?.value?.sizing != null
        ? primaryStyling.value.sizing === 'fill'
          ? 'fit'
          : 'default'
        : undefined,
    titlesTextAlign: primaryStyling?.labels?.alignment,
    primaryAlign: primaryStyling?.value?.alignment,
    primaryPosition: primaryStyling?.position,
    icon: iconCompat.toState(styling.icon?.name),
    iconAlign: styling.icon?.alignment,
    ...(hasSecondary
      ? stripUndefined({
          secondaryNameVisibility: getSecondaryNameVisibility(secondaryStyling?.label),
          secondaryAlign: secondaryStyling?.value?.alignment,
        })
      : {}),
  });
}

function convertStylingToAPIFormat(
  visualization: MetricVisualizationState,
  hasSecondary: boolean
): MetricStyling {
  const iconName = visualization.icon ? iconCompat.toAPI(visualization.icon) : undefined;

  return stripUndefined({
    density: visualization.density ?? LEGACY_METRIC_DENSITY,
    icon: iconName
      ? {
          name: iconName,
          alignment: visualization.iconAlign ?? DEFAULT_PRIMARY_ICON_ALIGNMENT,
        }
      : undefined,
    primary: stripUndefined({
      position: visualization.primaryPosition ?? DEFAULT_PRIMARY_POSITION,
      labels: {
        alignment: visualization.titlesTextAlign ?? DEFAULT_PRIMARY_LABELS_ALIGNMENT,
      },
      value: {
        sizing: visualization.valueFontMode === 'fit' ? 'fill' : 'auto',
        alignment:
          visualization.primaryAlign ??
          visualization.valuesTextAlign ??
          DEFAULT_PRIMARY_VALUE_ALIGNMENT,
      },
    }),
    secondary: hasSecondary
      ? {
          ...(isSecondaryLabelHidden(visualization)
            ? {
                label: {
                  visible: false,
                },
              }
            : {
                label: {
                  visible: true,
                  placement:
                    visualization.secondaryNameVisibility ?? DEFAULT_SECONDARY_LABEL_PLACEMENT,
                },
              }),
          value: {
            alignment: visualization.secondaryAlign ?? DEFAULT_SECONDARY_VALUE_ALIGNMENT,
          },
        }
      : undefined,
  });
}

function buildVisualizationState(config: MetricConfig): MetricVisualizationState {
  const layer = config;

  const [primaryMetric, secondaryMetric] = layer.metrics;

  if (isSecondaryMetric(primaryMetric)) {
    throw new Error('The first metric must be the primary metric.');
  }

  if (secondaryMetric && isPrimaryMetric(secondaryMetric)) {
    throw new Error('The second metric must be the secondary metric.');
  }

  // Without a max (bar background) or breakdown there is no data range to color
  // against, so a named palette colors a single value across an absolute range.
  const useNumericRangeForPalette =
    !layer.breakdown_by && primaryMetric.background_chart?.type !== 'bar';
  return {
    layerId: DEFAULT_LAYER_ID,
    layerType: 'data',
    metricAccessor: getAccessorName('metric'),
    ...(primaryMetric.apply_color_to ? { applyColorTo: primaryMetric.apply_color_to } : {}),
    ...(primaryMetric.color?.type === 'static'
      ? fromStaticColorAPIToLensState(primaryMetric.color)
      : {}),
    ...(isColorByValueColor(primaryMetric.color)
      ? {
          palette: fromColorByValueAPIToLensState(
            primaryMetric.color,
            LENS_METRIC_DEFAULT_COLOR_STEPS,
            useNumericRangeForPalette
          ),
        }
      : {}),
    ...(primaryMetric.subtitle ? { subtitle: primaryMetric.subtitle } : {}),
    showBar: false,
    ...convertStylingToStateFormat(layer.styling, !!secondaryMetric),
    ...(secondaryMetric
      ? {
          secondaryMetricAccessor: getAccessorName('secondary'),
          ...('compare' in secondaryMetric && secondaryMetric.compare
            ? fromCompareAPIToLensState(secondaryMetric.compare)
            : {}),
          ...(secondaryMetric.color && !isNoColor(secondaryMetric.color)
            ? { secondaryTrend: { type: 'static', color: secondaryMetric.color?.color } }
            : {}),
        }
      : {}),
    ...(layer.breakdown_by
      ? {
          breakdownByAccessor: getAccessorName('breakdown'),
          maxCols: layer.breakdown_by.columns,
        }
      : {}),
    ...(layer.breakdown_by?.collapse_by ? { collapseFn: layer.breakdown_by.collapse_by } : {}),
    ...(primaryMetric?.background_chart?.type === 'bar'
      ? {
          maxAccessor: getAccessorName('max'),
          showBar: true,
          ...(primaryMetric.background_chart.orientation != null
            ? { progressDirection: primaryMetric.background_chart.orientation }
            : {}),
        }
      : {}),

    ...(primaryMetric.background_chart?.type === 'trend'
      ? {
          trendlineLayerId: `${DEFAULT_LAYER_ID}_trendline`,
          trendlineLayerType: 'metricTrendline',
          trendlineMetricAccessor: `${ACCESSOR}_trendline`,
          trendlineTimeAccessor: HISTOGRAM_COLUMN_NAME,
          ...(secondaryMetric
            ? {
                trendlineSecondaryMetricAccessor: `${ACCESSOR}_secondary_trendline`,
              }
            : {}),

          ...(layer.breakdown_by
            ? {
                trendlineBreakdownByAccessor: `${ACCESSOR}_breakdown_trendline`,
              }
            : {}),
        }
      : {}),
  };
}

function fromCompareLensStateToAPI(
  compare: Extract<MetricVisualizationState['secondaryTrend'], { type: 'dynamic' }>
): MetricApiCompareType {
  // Older states may already include the suffix in the palette ID.
  const paletteId = getComparePaletteId(compare.paletteId) ?? DEFAULT_SECONDARY_COMPARE_TO_PALETTE;
  const sharedProps = {
    palette: compare.reversed ? (`${paletteId}${REVERSED_SUFFIX}` as const) : paletteId,
    icon: compare.visuals === 'icon' || compare.visuals === 'both',
    value: compare.visuals === 'value' || compare.visuals === 'both',
  };
  if (compare.baselineValue === 'primary') {
    return {
      to: 'primary',
      ...sharedProps,
    };
  }
  return {
    to: 'baseline',
    baseline: compare.baselineValue,
    ...sharedProps,
  };
}

// The runtime only draws the bar when `showBar` is set and there is a max (`showingBar`). The max
// of a hidden bar isn't drawn, so it isn't persisted in the API, where it only exists inside the bar.
const getShownBarMaxAccessor = (visualization: MetricVisualizationState) =>
  visualization.showBar ? visualization.maxAccessor : undefined;

function buildFromTextBasedLayer(
  layer: TextBasedLayer,
  metricAccessor: string,
  visualization: MetricVisualizationState
): WritableMetricConfigWithoutDataset {
  const shownMaxAccessor = getShownBarMaxAccessor(visualization);

  return enrichConfigurationWithVisualizationProperties(
    {
      type: 'metric',
      ...generateApiLayer(layer),
      metrics: [
        {
          type: 'primary',
          ...getValueApiColumn(metricAccessor, layer),
          ...(shownMaxAccessor
            ? {
                background_chart: {
                  type: 'bar',
                  max_value: getValueApiColumn(shownMaxAccessor, layer),
                  ...(visualization.progressDirection
                    ? { orientation: visualization.progressDirection }
                    : {}),
                },
              }
            : {}),
        },
        visualization.secondaryMetricAccessor
          ? {
              type: 'secondary',
              ...getValueApiColumn(visualization.secondaryMetricAccessor, layer),
            }
          : undefined,
      ].filter(nonNullable) as MetricConfig['metrics'],
      ...(visualization.breakdownByAccessor
        ? {
            breakdown_by: {
              ...getValueApiColumn(visualization.breakdownByAccessor, layer),
              columns: visualization.maxCols ?? LENS_METRIC_BREAKDOWN_DEFAULT_MAX_COLUMNS,
            },
          }
        : {}),
    },
    visualization
  );
}

function buildFromFormBasedLayer(
  layer: PersistedIndexPatternLayer,
  metricAccessor: string,
  visualization: MetricVisualizationState
): WritableMetricConfigWithoutDataset {
  const metric = operationFromColumn(metricAccessor, layer);
  if (!metric || !isAPIColumnOfMetricType(metric)) {
    throw Error('The primary metric must refer to a metric operation.');
  }

  const shownMaxAccessor = getShownBarMaxAccessor(visualization);
  const maxValue = shownMaxAccessor ? operationFromColumn(shownMaxAccessor, layer) : undefined;

  if (maxValue && isAPIColumnOfBucketType(maxValue)) {
    throw Error('The max value must refer to a metric operation.');
  }

  const primaryMetric = {
    type: 'primary',
    ...metric,
    ...(maxValue
      ? {
          background_chart: {
            type: 'bar',
            max_value: maxValue,
            ...(visualization.progressDirection
              ? { orientation: visualization.progressDirection }
              : {}),
          },
        }
      : {}),
  } as PrimaryMetricType;

  const metrics = [primaryMetric] as [PrimaryMetricType, SecondaryMetricType?];

  const secondaryMetricOperation = visualization.secondaryMetricAccessor
    ? operationFromColumn(visualization.secondaryMetricAccessor, layer)
    : undefined;

  if (secondaryMetricOperation) {
    if (!isAPIColumnOfMetricType(secondaryMetricOperation)) {
      throw Error('The secondary metric must refer to a metric operation.');
    }
    const secondaryMetric = {
      type: 'secondary',
      ...secondaryMetricOperation,
    } as SecondaryMetricType;
    metrics.push(secondaryMetric);
  }

  // eslint-disable-next-line @kbn/compat/typescript-naming-convention
  const breakdown_by = visualization.breakdownByAccessor
    ? operationFromColumn(visualization.breakdownByAccessor, layer)
    : undefined;
  if (breakdown_by && !isAPIColumnOfBucketType(breakdown_by)) {
    throw Error('The breakdown by must refer to a bucket operation.');
  }

  return enrichConfigurationWithVisualizationProperties(
    {
      type: 'metric',
      ...generateApiLayer(layer),
      metrics: metrics as MetricConfig['metrics'],
      ...(breakdown_by
        ? {
            breakdown_by: {
              ...breakdown_by,
              columns: visualization.maxCols ?? LENS_METRIC_BREAKDOWN_DEFAULT_MAX_COLUMNS,
            },
          }
        : {}),
    },
    visualization
  );
}

function enrichConfigurationWithVisualizationProperties(
  state: WritableMetricConfigWithoutDataset,
  visualization: MetricVisualizationState
): WritableMetricConfigWithoutDataset {
  const [primaryMetric, secondaryMetric] = state.metrics;

  if (isSecondaryMetric(primaryMetric)) {
    throw new Error('The first metric must be the primary metric.');
  }
  if (secondaryMetric != null && isPrimaryMetric(secondaryMetric)) {
    throw new Error('The second metric must be the secondary metric.');
  }
  if (primaryMetric) {
    if (visualization.subtitle) {
      primaryMetric.subtitle = visualization.subtitle;
    }

    if (
      visualization.trendlineLayerId &&
      visualization.trendlineMetricAccessor &&
      visualization.trendlineTimeAccessor
    ) {
      // Trend takes precedence; do not retain bar-only fields (e.g. max_value) on the API config.
      primaryMetric.background_chart = { type: 'trend' };
    }

    if (visualization.applyColorTo === 'value' || visualization.applyColorTo === 'background') {
      primaryMetric.apply_color_to = visualization.applyColorTo;
    }

    // The color/palette is derived from its own state presence, mirroring rendering: a color/palette
    // set without `apply_color_to` still paints the background.
    if (visualization.palette) {
      const colorByValue = fromColorByValueLensStateToAPI(
        visualization.palette,
        LENS_METRIC_DEFAULT_COLOR_STEPS
      );
      // A percentage-ranged palette (custom or named) only makes sense when there is a data range
      // to color against: a breakdown or a max (bar background). On a single value with neither,
      // only an absolute-ranged palette (`rangeType: 'number'`) is acceptable. If rangeType is `'percent'`,
      // we attempt to resolve to the equivalent static color, else coloring is dropped entirely (i.e. AUTO_COLOR).
      const isPercentagePalette = visualization.palette.params?.rangeType === 'percent';
      const isSingleValue = !state.breakdown_by && !getShownBarMaxAccessor(visualization);
      const hasInvalidRangeType = isPercentagePalette && isSingleValue;

      primaryMetric.color = hasInvalidRangeType
        ? (fromStaticColorLensStateToAPI(getSingleValuePercentColor(visualization.palette)) ??
          AUTO_COLOR)
        : (colorByValue ?? AUTO_COLOR);
    } else if (visualization.color) {
      primaryMetric.color = fromStaticColorLensStateToAPI(visualization.color);
    } else {
      primaryMetric.color = AUTO_COLOR;
    }
  }

  if (secondaryMetric) {
    // Leftover vis Label is what the chart paints; emit it as the API name so GET+PUT cannot change appearance.
    if (visualization.secondaryLabel) {
      secondaryMetric.label = visualization.secondaryLabel;
    }

    if (visualization.secondaryTrend?.type === 'dynamic') {
      secondaryMetric.compare = fromCompareLensStateToAPI(visualization.secondaryTrend);
    }

    if (visualization.secondaryTrend?.type === 'static' && visualization.secondaryTrend?.color) {
      secondaryMetric.color = {
        type: 'static',
        color: visualization.secondaryTrend.color,
      };
    } else {
      secondaryMetric.color = NO_COLOR;
    }
  }

  state.styling = convertStylingToAPIFormat(visualization, !!secondaryMetric);

  if (state.breakdown_by) {
    if (visualization.maxCols) {
      state.breakdown_by.columns = visualization.maxCols;
    }
    if (visualization.collapseFn) {
      state.breakdown_by.collapse_by = visualization.collapseFn;
    }
  }
  return state;
}

function reverseBuildVisualizationState(
  visualization: MetricVisualizationState,
  layer: PersistedIndexPatternLayer | TextBasedLayer,
  layerId: string,
  adHocDataViews: Record<string, DataViewSpec>,
  references: SavedObjectReference[],
  adhocReferences?: SavedObjectReference[]
): MetricConfig {
  const metricAccessor = getMetricAccessor(visualization);
  if (metricAccessor == null) {
    throw new Error('Metric accessor is missing in the visualization state');
  }

  const dataSource = buildDataSourceState(
    layer,
    layerId,
    adHocDataViews,
    references,
    adhocReferences
  );

  if (!dataSource || dataSource.type == null) {
    throw new DatasourceUnsupportedError();
  }

  return {
    data_source: dataSource satisfies MetricConfig['data_source'],
    ...(isTextBasedLayer(layer)
      ? buildFromTextBasedLayer(layer, metricAccessor, visualization)
      : buildFromFormBasedLayer(layer, metricAccessor, visualization)),
  } as MetricConfig;
}

function buildFormBasedLayer(layer: MetricConfigNoESQL): FormBasedPersistedState['layers'] {
  const [primaryMetric, secondaryMetric] = layer.metrics ?? [];
  if (!isAPIColumnOfMetricType(primaryMetric) || isSecondaryMetric(primaryMetric)) {
    throw Error('The primary metric must refer to a metric operation.');
  }
  const newPrimaryColumns = fromMetricAPItoLensState(primaryMetric);
  const newSecondaryColumns = secondaryMetric
    ? fromMetricAPItoLensState(secondaryMetric)
    : undefined;

  const layers: Record<string, PersistedIndexPatternLayer> = {
    ...generateLayer(DEFAULT_LAYER_ID, layer),
    ...(primaryMetric.background_chart?.type === 'trend'
      ? generateLayer(TRENDLINE_LAYER_ID, layer)
      : {}),
  };

  const defaultLayer = layers[DEFAULT_LAYER_ID];
  const trendLineLayer = layers[TRENDLINE_LAYER_ID];

  // Column ids of the metric columns as they live inside the trendline layer. They differ from the
  // main layer ids, so any reference into the trendline layer (e.g. a terms breakdown `orderBy`)
  // must use these to resolve to a column that actually exists in that layer.
  const trendlineMetricColumnId = `${ACCESSOR}_trendline`;
  const trendlineSecondaryColumnId = `${getAccessorName('secondary')}_trendlineX0`;

  if (trendLineLayer) {
    trendLineLayer.linkToLayers = [DEFAULT_LAYER_ID];
  }

  addLayerColumn(defaultLayer, getAccessorName('metric'), newPrimaryColumns);
  if (trendLineLayer) {
    // Histogram first so columnOrder matches editor-built trendline layers and tabify agg order.
    addLayerColumn(
      trendLineLayer,
      HISTOGRAM_COLUMN_NAME,
      fromDateHistogramLensApiToLensState({
        operation: 'date_histogram',
        field: '',
        suggested_interval: 'auto',
        use_original_time_range: false,
        include_empty_rows: true,
        drop_partial_intervals: false,
      })
    );
    addLayerColumn(trendLineLayer, trendlineMetricColumnId, newPrimaryColumns);
  }

  if (layer.breakdown_by) {
    const columnName = getAccessorName('breakdown');
    const breakdownApiColumn = layer.breakdown_by as LensApiBucketOperations;

    // A metric `rank_by.metric_index` resolves against this list, so the metric ids must match the
    // ids of the metric columns in the layer the breakdown belongs to (main vs. trendline). Each
    // call returns a fresh column so the two layers never share one mutable object.
    const buildBreakdownColumn = (metricId: string, secondaryId: string) =>
      fromBucketLensApiToLensState(breakdownApiColumn, [
        ...newPrimaryColumns.map((column) => ({ column, id: metricId })),
        ...(newSecondaryColumns ?? []).map((column) => ({ column, id: secondaryId })),
      ]);

    addLayerColumn(
      defaultLayer,
      columnName,
      buildBreakdownColumn(getAccessorName('metric'), getAccessorName('secondary')),
      true
    );

    if (trendLineLayer) {
      addLayerColumn(
        trendLineLayer,
        `${columnName}_trendline`,
        buildBreakdownColumn(trendlineMetricColumnId, trendlineSecondaryColumnId),
        true
      );
    }
  }

  if (newSecondaryColumns?.length) {
    const columnName = getAccessorName('secondary');
    addLayerColumn(defaultLayer, columnName, newSecondaryColumns);
    if (trendLineLayer) {
      addLayerColumn(trendLineLayer, trendlineSecondaryColumnId, newSecondaryColumns);
    }
  }

  if (primaryMetric.background_chart?.type === 'bar') {
    const columnName = getAccessorName('max');
    const newColumn = fromMetricAPItoLensState(primaryMetric.background_chart.max_value);

    addLayerColumn(defaultLayer, columnName, newColumn);
    if (trendLineLayer) {
      addLayerColumn(trendLineLayer, `${columnName}_trendlineX0`, newColumn, false);
    }
  }

  return layers;
}

function getValueColumns(layer: MetricConfigESQL) {
  const [primaryMetric, secondaryMetric] = layer.metrics ?? [];
  if (isSecondaryMetric(primaryMetric)) {
    throw Error('The primary metric must refer to a metric operation.');
  }
  if (secondaryMetric && isPrimaryMetric(secondaryMetric)) {
    throw Error('The secondary metric must refer to a metric operation.');
  }
  return [
    ...(layer.breakdown_by
      ? [getValueColumn(getAccessorName('breakdown'), layer.breakdown_by)]
      : []),
    getValueColumn(getAccessorName('metric'), primaryMetric, 'number'),
    ...(primaryMetric.background_chart?.type === 'bar'
      ? [getValueColumn(getAccessorName('max'), primaryMetric.background_chart.max_value, 'number')]
      : []),
    ...(secondaryMetric
      ? [getValueColumn(getAccessorName('secondary'), secondaryMetric, 'number')]
      : []),
  ];
}

type MetricAttributes = Extract<
  TypedLensSerializedState['attributes'],
  { visualizationType: 'lnsMetric' }
>;

export type MetricAttributesWithoutFiltersAndQuery = Omit<MetricAttributes, 'state'> & {
  state: Omit<MetricAttributes['state'], 'filters' | 'query'>;
};

/**
 * Type guard that narrows a TextBasedLayer to one with a defined index and an ES|QL query.
 * Both fields are optional on TextBasedLayer, and query is the broad AggregateQuery union;
 * this guard ensures index is a string and query is specifically the { esql: string } variant.
 */
function isEsqlLayerWithIndex(
  layer: TextBasedLayer | undefined
): layer is TextBasedLayer & { index: string; query: { esql: string } } {
  return Boolean(layer?.index && layer.query && 'esql' in layer.query);
}

/**
 * Builds a text-based trendline layer for ES|QL metric charts.
 * The trendline layer needs its own ES|QL query with BUCKET() time bucketing
 * and copies of the metric columns from the main layer.
 */
function buildEsqlTrendlineLayer(
  config: MetricConfig,
  mainLayer: {
    index: string;
    query: { esql: string };
    timeField?: string;
    columns: TextBasedLayerColumn[];
  }
): { layer: TextBasedLayer; dataViewId: string } | undefined {
  const [primaryMetric] = config.metrics ?? [];
  if (
    !primaryMetric ||
    isSecondaryMetric(primaryMetric) ||
    primaryMetric.background_chart?.type !== 'trend'
  )
    return undefined;

  const dataSource = 'data_source' in config ? config.data_source : undefined;
  if (!dataSource || dataSource.type !== 'esql') return undefined;

  const timeField =
    mainLayer.timeField ??
    (queryHasTsSourceCommand(dataSource.query) ? LENS_DEFAULT_TIME_FIELD : undefined);
  if (!timeField) return undefined;

  const metricColumn = mainLayer.columns.find((c) => c.columnId === getAccessorName('metric'));
  const secondaryColumn = mainLayer.columns.find(
    (c) => c.columnId === getAccessorName('secondary')
  );
  const breakdownColumn = mainLayer.columns.find(
    (c) => c.columnId === getAccessorName('breakdown')
  );

  // Build the trendline query: take the main query and add time bucketing.
  // For queries without STATS, raw metric columns are aggregated and breakdown
  // columns are preserved in BY so the generated query columns match the layer columns.
  let trendlineQueryResult: ReturnType<typeof buildTrendlineQueryWithMetricFieldMap>;
  try {
    trendlineQueryResult = buildTrendlineQueryWithMetricFieldMap(
      dataSource.query,
      timeField,
      [metricColumn, secondaryColumn]
        .filter((c): c is TextBasedLayerColumn => Boolean(c))
        .map((c) => c.fieldName),
      breakdownColumn ? [breakdownColumn.fieldName] : []
    );
  } catch (error) {
    throw new Error(
      `Failed to build ES|QL trendline query for metric chart: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  // Build trendline columns: time bucket + copies of metric columns from main layer.
  // Use the query helper's resolved result column so aliased TBUCKET expressions
  // map to their actual ES|QL result field.
  const timeColumn: TextBasedLayerColumn = {
    columnId: HISTOGRAM_COLUMN_NAME,
    fieldName: trendlineQueryResult.timeField,
    meta: { type: 'date' },
  };

  const trendlineColumns: TextBasedLayerColumn[] = [
    timeColumn,
    ...(metricColumn
      ? [
          {
            ...metricColumn,
            columnId: `${ACCESSOR}_trendline`,
            fieldName:
              trendlineQueryResult.metricFieldMap.get(metricColumn.fieldName) ??
              metricColumn.fieldName,
          },
        ]
      : []),
  ];

  // Add secondary metric column if present
  if (secondaryColumn) {
    trendlineColumns.push({
      ...secondaryColumn,
      columnId: `${getAccessorName('secondary')}_trendline`,
      fieldName:
        trendlineQueryResult.metricFieldMap.get(secondaryColumn.fieldName) ??
        secondaryColumn.fieldName,
    });
  }

  // Add breakdown column if present
  if (breakdownColumn) {
    trendlineColumns.push({
      ...breakdownColumn,
      columnId: `${getAccessorName('breakdown')}_trendline`,
    });
  }

  const dataSourceIndex = getDataSourceIndex(dataSource);
  const dataViewId = generateAdHocDataViewId({ ...dataSourceIndex, dataSourceType: 'esql' });

  return {
    layer: {
      index: dataViewId,
      query: { esql: trendlineQueryResult.query },
      timeField,
      columns: trendlineColumns,
    },
    dataViewId,
  };
}

export function fromAPItoLensState(config: MetricConfig): MetricAttributesWithoutFiltersAndQuery {
  // buildDatasourceStates passes layer configs as `unknown` since it's shared across all chart
  // types. The cast is safe here because this callback is only invoked for form-based (non-ES|QL)
  // data sources, which are always MetricConfigNoESQL for metric charts.
  const _buildDataLayer = (cfg: unknown, _i: number) =>
    buildFormBasedLayer(cfg as MetricConfigNoESQL);

  const { layers, usedDataviews } = buildDatasourceStates(config, _buildDataLayer, getValueColumns);

  const visualization = buildVisualizationState(config);

  // For ES|QL metric charts with trendlines, create the trendline text-based layer.
  // buildDatasourceStates only creates the main layer; the trendline needs its own
  // layer with a BUCKET() time-bucketing query.
  //
  // If the query has no time field, skip the layer only — keep the visualization
  // trendline accessors. Lens hydration rebuilds the layer after DataViews provide
  // timeField. Clearing accessors here would drop the sparkline for good.
  const trendlineLayerId = (visualization as MetricVisualizationState).trendlineLayerId;
  const mainLayer = layers.textBased?.layers?.[DEFAULT_LAYER_ID];
  if (trendlineLayerId && isEsqlLayerWithIndex(mainLayer)) {
    const trendlineResult = buildEsqlTrendlineLayer(config, {
      index: mainLayer.index,
      query: { esql: mainLayer.query.esql },
      timeField: mainLayer.timeField,
      columns: mainLayer.columns,
    });
    if (trendlineResult) {
      layers.textBased = {
        ...layers.textBased,
        layers: {
          ...layers.textBased!.layers,
          [trendlineLayerId]: trendlineResult.layer,
        },
      };
      // Register the trendline layer's dataview so ad-hoc dataviews are generated
      const dataSource = 'data_source' in config ? config.data_source : undefined;
      if (dataSource) {
        const dataSourceIndex = getDataSourceIndex(dataSource);
        usedDataviews[trendlineLayerId] = {
          type: 'adHocDataView',
          ...dataSourceIndex,
          ...(dataSource.type === 'esql'
            ? { dataSourceType: 'esql' as const, esqlQuery: dataSource.query }
            : {}),
        };
      }
    }
  }

  const { adHocDataViews, internalReferences } = getAdhocDataviews(usedDataviews);

  const regularDataViewsByLayer: Record<string, string> = {};
  for (const [layerId, dv] of Object.entries(usedDataviews)) {
    if (dv.type === 'dataView') {
      regularDataViewsByLayer[layerId] = dv.id;
    }
  }
  const references = Object.keys(regularDataViewsByLayer).length
    ? buildReferences(regularDataViewsByLayer)
    : [];

  return {
    visualizationType: 'lnsMetric',
    ...getSharedChartAPIToLensState(config),
    references,
    version: LENS_ITEM_LATEST_VERSION,
    state: {
      datasourceStates: layers,
      internalReferences,
      visualization,
      adHocDataViews,
    },
  };
}

export function fromLensStateToAPI(config: LensAttributes): MetricConfig {
  const { state } = config;
  const visualization = state.visualization as MetricVisualizationState;
  const layers = getDatasourceLayers(state);
  const [layerId, layer] = getLensStateLayer(layers, visualization.layerId);

  const visualizationState = {
    ...getSharedChartLensStateToAPI(config),
    ...reverseBuildVisualizationState(
      visualization,
      layer,
      layerId ?? DEFAULT_LAYER_ID,
      config.state.adHocDataViews ?? {},
      config.references,
      config.state.internalReferences
    ),
  };

  return visualizationState;
}
