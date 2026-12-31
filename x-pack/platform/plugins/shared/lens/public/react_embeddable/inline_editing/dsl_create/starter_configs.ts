/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LensConfig } from '@kbn/lens-embeddable-utils';
import { LensConfigBuilder } from '@kbn/lens-embeddable-utils';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { DataViewsContract } from '@kbn/data-views-plugin/public';
import type { TypedLensSerializedState } from '@kbn/lens-common';
import { i18n } from '@kbn/i18n';

export type StarterChartId = 'line' | 'metric' | 'table' | 'bar';

export interface StarterConfig {
  id: StarterChartId;
  title: string;
  description: string;
  attributes: TypedLensSerializedState['attributes'];
}

/** A data view can seed the starter charts only when it has a time field. */
export const getTimeFieldName = (dataView: DataView | undefined): string | undefined =>
  dataView?.timeFieldName ?? undefined;

const getConfigs = (
  index: string,
  timeFieldName: string
): Array<Pick<StarterConfig, 'id' | 'title' | 'description'> & { config: LensConfig }> => {
  const dataset = { index, timeFieldName };
  const requestsOverTime = i18n.translate('xpack.lens.dslCreate.requestsOverTimeTitle', {
    defaultMessage: 'Requests over time',
  });
  const countLabel = i18n.translate('xpack.lens.dslCreate.countLabel', {
    defaultMessage: 'Count of records',
  });

  return [
    {
      id: 'line',
      title: i18n.translate('xpack.lens.dslCreate.lineTitle', { defaultMessage: 'Time series' }),
      description: i18n.translate('xpack.lens.dslCreate.lineDescription', {
        defaultMessage: 'Requests over time',
      }),
      config: {
        chartType: 'xy',
        title: requestsOverTime,
        dataset,
        layers: [
          {
            type: 'series',
            seriesType: 'line',
            xAxis: timeFieldName,
            yAxis: [{ label: countLabel, value: 'count()' }],
          },
        ],
      },
    },
    {
      id: 'metric',
      title: i18n.translate('xpack.lens.dslCreate.metricTitle', { defaultMessage: 'Metric' }),
      description: i18n.translate('xpack.lens.dslCreate.metricDescription', {
        defaultMessage: 'Total requests',
      }),
      config: {
        chartType: 'metric',
        title: '',
        dataset,
        label: countLabel,
        value: 'count()',
      },
    },
    {
      id: 'table',
      title: i18n.translate('xpack.lens.dslCreate.tableTitle', { defaultMessage: 'Table' }),
      description: i18n.translate('xpack.lens.dslCreate.tableDescription', {
        defaultMessage: 'Requests by timestamp',
      }),
      config: {
        chartType: 'table',
        title: requestsOverTime,
        dataset,
        label: countLabel,
        value: 'count()',
        // hourly buckets, Lens labels the column "<time field> per hour"
        breakdown: [{ type: 'dateHistogram', field: timeFieldName, minimumInterval: '1h' }],
      },
    },
    {
      id: 'bar',
      title: i18n.translate('xpack.lens.dslCreate.barTitle', { defaultMessage: 'Bar chart' }),
      description: i18n.translate('xpack.lens.dslCreate.barDescription', {
        defaultMessage: 'Requests over time',
      }),
      config: {
        chartType: 'xy',
        title: requestsOverTime,
        dataset,
        layers: [
          {
            type: 'series',
            seriesType: 'bar',
            xAxis: timeFieldName,
            yAxis: [{ label: countLabel, value: 'count()' }],
          },
        ],
      },
    },
  ];
};

/**
 * Builds the Lens documents offered when creating a DSL visualization from scratch.
 * Returns an empty list when the data view cannot seed a time based chart.
 */
interface TableColumnState {
  columnId: string;
}

interface TableLayerState {
  columns: Record<string, unknown>;
  columnOrder: string[];
}

/**
 * The config builder names table breakdown columns after the metric formula column
 * (e.g. `metric_formula_accessor_breakdown_0`). Lens treats every column whose id starts with a
 * formula column id as part of that formula and drops it while expanding the formula, so the
 * time column would vanish. The breakdowns get ids of their own here, and lead the table.
 */
export const prepareTableColumns = (
  attributes: TypedLensSerializedState['attributes']
): TypedLensSerializedState['attributes'] => {
  const visualization = attributes.state.visualization as { columns: TableColumnState[] };
  const [metricColumn, ...breakdownColumns] = visualization.columns;
  const metricId = metricColumn.columnId;
  const rename = (columnId: string) =>
    columnId.startsWith(`${metricId}_`) ? columnId.slice(metricId.length + 1) : columnId;

  const { formBased } = attributes.state.datasourceStates;
  const layers = Object.fromEntries(
    Object.entries((formBased?.layers ?? {}) as Record<string, TableLayerState>).map(
      ([layerId, layer]) => [
        layerId,
        {
          ...layer,
          columns: Object.fromEntries(
            Object.entries(layer.columns).map(([columnId, column]) => [rename(columnId), column])
          ),
          columnOrder: layer.columnOrder.map(rename),
        },
      ]
    )
  );

  return {
    ...attributes,
    state: {
      ...attributes.state,
      datasourceStates: {
        ...attributes.state.datasourceStates,
        formBased: { ...formBased, layers },
      },
      visualization: {
        ...visualization,
        columns: [
          ...breakdownColumns.map(({ columnId, ...column }) => ({
            ...column,
            columnId: rename(columnId),
          })),
          metricColumn,
        ],
      },
    },
  } as TypedLensSerializedState['attributes'];
};

export const buildStarterConfigs = async (
  dataViews: DataViewsContract,
  dataView: DataView | undefined
): Promise<StarterConfig[]> => {
  const timeFieldName = getTimeFieldName(dataView);
  if (!dataView?.id || !timeFieldName) {
    return [];
  }
  const builder = new LensConfigBuilder(dataViews);
  const configs = getConfigs(dataView.id, timeFieldName);
  return Promise.all(
    configs.map(async ({ config, ...rest }) => {
      const attributes = (await builder.build(config)) as TypedLensSerializedState['attributes'];
      return {
        ...rest,
        attributes: rest.id === 'table' ? prepareTableColumns(attributes) : attributes,
      };
    })
  );
};
