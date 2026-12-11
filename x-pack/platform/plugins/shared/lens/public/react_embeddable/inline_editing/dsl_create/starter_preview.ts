/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fromExpression } from '@kbn/interpreter';
import type {
  Datatable,
  DatatableColumn,
  ExpressionAstExpression,
} from '@kbn/expressions-plugin/common';
import type {
  DatasourceLayers,
  DatasourceMap,
  IndexPatternMap,
  TypedLensSerializedState,
  VisualizationMap,
} from '@kbn/lens-common';
import type { DataViewsContract } from '@kbn/data-views-plugin/public';
import moment from 'moment';
import { loadIndexPatterns } from '../../../data_views_service/loader';
import { loadInitialState } from '../../../datasources/form_based/loader';
import type { StarterChartId } from './starter_configs';
import type { StarterSampleData } from './starter_sample_data';
import { SAMPLE_COUNT_LABEL, STARTER_SAMPLE_DATA } from './starter_sample_data';

// the starter configs must not touch the user's last used data view
const inMemoryStorage = {
  get: () => null,
  set: () => {},
  remove: () => {},
  clear: () => {},
};

export const SAMPLE_DATA_VARIABLE = 'dslCreateSampleData';

// formula columns are expanded against a date range, any recent range works for the sample data
const SAMPLE_RANGE_HOURS = 24;

interface PreviewDeps {
  chartId: StarterChartId;
  attributes: TypedLensSerializedState['attributes'];
  visualizationMap: VisualizationMap;
  datasourceMap: DatasourceMap;
  dataViews: DataViewsContract;
}

export interface StarterPreview {
  expression: ExpressionAstExpression;
  data: Datatable;
}

// The config builder registers data views as ad hoc, so their links are internal references
const getAllReferences = ({ references, state }: TypedLensSerializedState['attributes']) => [
  ...references,
  ...(state.internalReferences ?? []),
];

const getDataViewId = (attributes: TypedLensSerializedState['attributes']) =>
  getAllReferences(attributes).find(({ type }) => type === 'index-pattern')?.id;

// Thumbnails are too small for axis labels and titles, so they are hidden in the preview only
const getPreviewVisualizationState = ({
  visualizationType,
  state,
}: TypedLensSerializedState['attributes']) =>
  visualizationType === 'lnsXY'
    ? {
        ...(state.visualization as Record<string, unknown>),
        tickLabelsVisibilitySettings: { x: false, yLeft: false, yRight: false },
        axisTitlesVisibilitySettings: { x: false, yLeft: false, yRight: false },
      }
    : state.visualization;

const createSampleDatatable = (
  columns: Array<{
    columnId: string;
    label: string;
    dataType: string;
    isBucketed: boolean;
    field?: string;
  }>,
  { points, total, interval, timestampFormat, timestampLabel }: StarterSampleData
): Datatable => {
  const datatableColumns: DatatableColumn[] = columns.map(
    ({ columnId, label, dataType, field }) => {
      if (dataType === 'date') {
        return {
          id: columnId,
          name: timestampLabel,
          meta: {
            type: 'date',
            field,
            source: 'esaggs',
            sourceParams: {
              type: 'date_histogram',
              params: { field, interval, used_interval: interval },
            },
            params: { id: 'date', params: { pattern: timestampFormat } },
          },
        };
      }
      return {
        id: columnId,
        name: dataType === 'number' ? SAMPLE_COUNT_LABEL : label,
        meta: {
          type: dataType === 'number' ? 'number' : 'string',
          field,
          source: 'esaggs',
          sourceParams: { type: 'count' },
          params: { id: dataType === 'number' ? 'number' : 'string' },
        },
      };
    }
  );

  // charts without a time bucket (metric) get a single row holding the total
  const sourceRows = points ?? [{ timestamp: '', count: total ?? 0 }];
  const rows = sourceRows.map(({ timestamp, count }, rowIndex) =>
    columns.reduce<Record<string, string | number>>((row, { columnId, dataType }) => {
      if (dataType === 'date') {
        row[columnId] = moment(timestamp).valueOf();
      } else if (dataType === 'number') {
        row[columnId] = count;
      } else {
        row[columnId] = `value ${rowIndex + 1}`;
      }
      return row;
    }, {})
  );

  return { type: 'datatable', columns: datatableColumns, rows };
};

/**
 * Builds the expression of a starter chart with the real Lens visualization, replacing
 * the Elasticsearch request with a static datatable so the preview works offline.
 */
export const buildStarterPreview = async ({
  chartId,
  attributes,
  visualizationMap,
  datasourceMap,
  dataViews,
}: PreviewDeps): Promise<StarterPreview | undefined> => {
  const visualization = visualizationMap[attributes.visualizationType];
  const datasource = datasourceMap.formBased;
  const dataViewId = getDataViewId(attributes);
  const persistedState = attributes.state.datasourceStates.formBased;
  if (!visualization || !datasource || !dataViewId || !persistedState) {
    return undefined;
  }

  const indexPatterns: IndexPatternMap = await loadIndexPatterns({
    dataViews,
    patterns: [dataViewId],
    cache: {},
    adHocDataViews: attributes.state.adHocDataViews,
  });

  // Same as datasource.initialize, but it also takes the date range formula columns expand against
  const state = loadInitialState({
    persistedState,
    references: getAllReferences(attributes),
    defaultIndexPatternId: dataViewId,
    storage: inMemoryStorage,
    indexPatternRefs: [{ id: dataViewId, title: indexPatterns[dataViewId]?.title ?? '' }],
    indexPatterns,
    dateRange: {
      fromDate: moment().subtract(SAMPLE_RANGE_HOURS, 'hours').toISOString(),
      toDate: moment().toISOString(),
    },
  });

  const layerIds = Object.keys(state.layers);
  if (!layerIds.length) {
    return undefined;
  }

  const datasourceLayers: DatasourceLayers = {};
  layerIds.forEach((layerId) => {
    datasourceLayers[layerId] = datasource.getPublicAPI({ state, layerId, indexPatterns });
  });

  const firstLayerApi = datasourceLayers[layerIds[0]];
  if (!firstLayerApi) {
    return undefined;
  }
  const columns = firstLayerApi.getTableSpec().flatMap(({ columnId, fields }) => {
    const operation = firstLayerApi.getOperationForColumnId(columnId);
    return operation
      ? [
          {
            columnId,
            label: operation.label,
            dataType: operation.dataType,
            isBucketed: operation.isBucketed,
            field: fields[0],
          },
        ]
      : [];
  });

  const sampleDataExpression: ExpressionAstExpression = {
    type: 'expression',
    chain: [{ type: 'function', function: 'var', arguments: { name: [SAMPLE_DATA_VARIABLE] } }],
  };
  const datasourceExpressions = Object.fromEntries(
    layerIds.map((layerId) => [layerId, sampleDataExpression])
  );

  const expression = visualization.toExpression(
    getPreviewVisualizationState(attributes),
    datasourceLayers,
    {},
    datasourceExpressions
  );
  if (!expression) {
    return undefined;
  }

  return {
    expression: typeof expression === 'string' ? fromExpression(expression) : expression,
    data: createSampleDatatable(columns, STARTER_SAMPLE_DATA[chartId]),
  };
};
