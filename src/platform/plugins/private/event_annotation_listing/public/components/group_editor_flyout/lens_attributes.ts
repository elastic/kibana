/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  isEsqlAnnotationConfig,
  type EventAnnotationGroupConfig,
} from '@kbn/event-annotation-common';
import { getIndexPatternFromESQLQuery } from '@kbn/esql-utils';
import type { FieldBasedIndexPatternColumn, TypedLensByValueInput } from '@kbn/lens-plugin/public';

export const DATA_LAYER_ID = 'data-layer-id';
export const DATE_HISTOGRAM_COLUMN_ID = 'date-histogram-column-id';
const ANNOTATION_LAYER_ID = 'annotation-layer-id';

export const getLensAttributes = (group: EventAnnotationGroupConfig, timeField: string) =>
  ({
    title: 'Line visualization with annotation layer', // TODO - should this be translated?
    description: '',
    visualizationType: 'lnsXY',
    type: 'lens',
    state: {
      visualization: {
        legend: {
          isVisible: true,
          position: 'right',
        },
        valueLabels: 'hide',
        fittingFunction: 'None',
        axisTitlesVisibilitySettings: {
          x: true,
          yLeft: true,
          yRight: true,
        },
        tickLabelsVisibilitySettings: {
          x: true,
          yLeft: true,
          yRight: true,
        },
        labelsOrientation: {
          x: 0,
          yLeft: 0,
          yRight: 0,
        },
        gridlinesVisibilitySettings: {
          x: true,
          yLeft: true,
          yRight: true,
        },
        preferredSeriesType: 'line',
        layers: [
          {
            layerId: DATA_LAYER_ID,
            accessors: ['a7264a99-cd42-4b3f-855f-05364df71a71'],
            position: 'top',
            seriesType: 'line',
            showGridlines: false,
            layerType: 'data',
            xAccessor: [DATE_HISTOGRAM_COLUMN_ID],
          },
          {
            layerId: ANNOTATION_LAYER_ID,
            layerType: 'annotations',
            persistanceType: 'byValue',
            ...group,
          },
        ],
      },
      query: {
        query: '',
        language: 'kuery',
      },
      filters: [],
      showBorder: false,
      datasourceStates: {
        formBased: {
          layers: {
            [DATA_LAYER_ID]: {
              columns: {
                [DATE_HISTOGRAM_COLUMN_ID]: {
                  label: 'timestamp',
                  dataType: 'date',
                  operationType: 'date_histogram',
                  sourceField: timeField,
                  isBucketed: true,
                  scale: 'interval',
                  params: {
                    interval: 'auto',
                    includeEmptyRows: true,
                    dropPartials: false,
                  },
                } as FieldBasedIndexPatternColumn,
                'a7264a99-cd42-4b3f-855f-05364df71a71': {
                  label: 'Count of records',
                  dataType: 'number',
                  operationType: 'count',
                  isBucketed: false,
                  scale: 'ratio',
                  sourceField: '___records___',
                  params: {
                    emptyAsNull: true,
                  },
                } as FieldBasedIndexPatternColumn,
              },
              columnOrder: [DATE_HISTOGRAM_COLUMN_ID, 'a7264a99-cd42-4b3f-855f-05364df71a71'],
              incompleteColumns: {},
              sampling: 1,
            },
          },
        },
        textBased: {
          layers: {},
        },
      },

      ...(group.dataViewSpec
        ? {
            internalReferences: [
              {
                type: 'index-pattern',
                id: group.dataViewSpec.id!,
                name: `indexpattern-datasource-layer-${DATA_LAYER_ID}`,
              },
              {
                type: 'index-pattern',
                id: group.dataViewSpec.id!,
                name: `xy-visualization-layer-${ANNOTATION_LAYER_ID}`,
              },
            ],
            adHocDataViews: {
              [group.dataViewSpec.id!]: group.dataViewSpec,
            },
          }
        : { internalReferences: [], adHocDataViews: {} }),
    },
    references:
      group.dataViewSpec || !group.indexPatternId
        ? []
        : [
            {
              type: 'index-pattern',
              id: group.indexPatternId,
              name: `indexpattern-datasource-layer-${DATA_LAYER_ID}`,
            },
          ],
    version: 3 as const,
  }) as TypedLensByValueInput['attributes'];

export const getCurrentTimeField = (attributes: TypedLensByValueInput['attributes']) => {
  return (
    attributes.state.datasourceStates?.formBased?.layers[DATA_LAYER_ID].columns[
      DATE_HISTOGRAM_COLUMN_ID
    ] as FieldBasedIndexPatternColumn
  ).sourceField;
};

const ESQL_COUNT_COLUMN = 'count';
const ESQL_BUCKET_COLUMN = 'buckets';
const DEFAULT_ESQL_TIME_FIELD = '@timestamp';

/** What an ES|QL preview chart reads when a group has no data view. */
export interface EsqlPreviewSource {
  readonly indexPattern: string;
  readonly timeField: string;
}

/**
 * A group with no data view is previewed over the source and time field of its first ES|QL
 * annotation; with no ES|QL annotation there is nothing to preview against.
 */
export const getEsqlPreviewSource = (
  group: EventAnnotationGroupConfig
): EsqlPreviewSource | undefined => {
  const esqlAnnotation = group.annotations.find(isEsqlAnnotationConfig);
  const indexPattern = esqlAnnotation
    ? getIndexPatternFromESQLQuery(esqlAnnotation.query.esql)
    : '';
  if (!esqlAnnotation || !indexPattern) {
    return undefined;
  }
  return { indexPattern, timeField: esqlAnnotation.timeField ?? DEFAULT_ESQL_TIME_FIELD };
};

/** An ES|QL count-over-time chart with the group's annotations, for groups without a data view. */
export const getEsqlPreviewLensAttributes = (
  group: EventAnnotationGroupConfig,
  { indexPattern, timeField }: EsqlPreviewSource
) => {
  const esql = `FROM ${indexPattern} | STATS ${ESQL_COUNT_COLUMN} = COUNT(*) BY ${ESQL_BUCKET_COLUMN} = BUCKET(${timeField}, 75, ?_tstart, ?_tend)`;
  const adHocDataViewId = `annotation-group-preview-${indexPattern}`;
  return {
    title: 'ES|QL line visualization with annotation layer',
    description: '',
    visualizationType: 'lnsXY',
    type: 'lens',
    state: {
      visualization: {
        legend: { isVisible: true, position: 'right' },
        valueLabels: 'hide',
        fittingFunction: 'None',
        preferredSeriesType: 'line',
        layers: [
          {
            layerId: DATA_LAYER_ID,
            accessors: [ESQL_COUNT_COLUMN],
            seriesType: 'line',
            layerType: 'data',
            xAccessor: ESQL_BUCKET_COLUMN,
          },
          {
            layerId: ANNOTATION_LAYER_ID,
            layerType: 'annotations',
            persistanceType: 'byValue',
            annotations: group.annotations,
            ignoreGlobalFilters: group.ignoreGlobalFilters,
            // Lens only draws annotation layers that carry a data view, even ones that run their
            // own ES|QL queries, so the layer uses the preview chart's ES|QL data view
            indexPatternId: adHocDataViewId,
          },
        ],
      },
      query: { esql },
      filters: [],
      datasourceStates: {
        textBased: {
          layers: {
            [DATA_LAYER_ID]: {
              index: adHocDataViewId,
              query: { esql },
              timeField,
              columns: [
                {
                  columnId: ESQL_COUNT_COLUMN,
                  fieldName: ESQL_COUNT_COLUMN,
                  label: ESQL_COUNT_COLUMN,
                  customLabel: false,
                  meta: { type: 'number', esType: 'long' },
                  inMetricDimension: true,
                },
                {
                  columnId: ESQL_BUCKET_COLUMN,
                  fieldName: ESQL_BUCKET_COLUMN,
                  label: ESQL_BUCKET_COLUMN,
                  customLabel: false,
                  meta: { type: 'date', esType: 'date' },
                },
              ],
            },
          },
        },
      },
      internalReferences: [
        {
          type: 'index-pattern',
          id: adHocDataViewId,
          name: `xy-visualization-layer-${ANNOTATION_LAYER_ID}`,
        },
      ],
      adHocDataViews: {
        [adHocDataViewId]: {
          id: adHocDataViewId,
          title: indexPattern,
          name: indexPattern,
          timeFieldName: timeField,
          type: 'esql',
          sourceFilters: [],
          fieldFormats: {},
          runtimeFieldMap: {},
          allowNoIndex: false,
          allowHidden: false,
        },
      },
    },
    references: [],
    version: 3 as const,
  } as TypedLensByValueInput['attributes'];
};
