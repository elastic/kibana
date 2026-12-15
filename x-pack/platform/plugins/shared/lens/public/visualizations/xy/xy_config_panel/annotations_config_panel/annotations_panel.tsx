/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { EuiCallOut, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { DatatableUtilitiesService } from '@kbn/data-plugin/common';
import { AnnotationEditorControls } from '@kbn/event-annotation-components';
import { isEsqlAnnotationConfig, type EventAnnotationConfig } from '@kbn/event-annotation-common';
import type { AggregateQuery } from '@kbn/es-query';
import type { DatatableColumn } from '@kbn/expressions-plugin/common';
import { getESQLQueryColumns, getESQLTimeField } from '@kbn/esql-utils';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { DataViewsPublicPluginStart, DataView } from '@kbn/data-views-plugin/public';
import moment from 'moment';
import { search } from '@kbn/data-plugin/public';
import type {
  LensAppServices,
  FramePublicAPI,
  VisualizationDimensionEditorProps,
  XYVisualizationState,
  XYAnnotationLayerConfig,
  XYDataLayerConfig,
} from '@kbn/lens-common';
import { LENS_APP_NAME } from '../../../../../common/constants';
import { DONT_CLOSE_DIMENSION_CONTAINER_ON_CLICK_CLASS, isEsqlChart } from '../../../../utils';
import { getTimeRangeFilter } from '../../../../app_plugin/shared/edit_on_the_fly/get_time_range_filter';
import { updateLayer } from '../../toolbar';
import { isDataLayer } from '../../visualization_helpers';
import { getGridAttrs } from '../../../../app_plugin/shared/edit_on_the_fly/helpers';
import { useLensSelector, selectProjectRouting } from '../../../../state_management';
import { EsqlAnnotationControls } from './esql_annotation_controls';

export const AnnotationsPanel = (
  props: VisualizationDimensionEditorProps<XYVisualizationState> & {
    datatableUtilities: DatatableUtilitiesService;
    dataViewsService: DataViewsPublicPluginStart;
  }
) => {
  const { state, setState, layerId, accessor, frame, isReadOnly = false } = props;

  // we don't listen to the state prop after the initial render, because we don't want to
  // slow the annotation settings UI updates down on a full Redux state update
  const [localState, setLocalState] = useState<XYVisualizationState>(state);

  const index = localState.layers.findIndex((l) => l.layerId === layerId);
  const localLayer = localState.layers.find(
    (l) => l.layerId === layerId
  ) as XYAnnotationLayerConfig;

  const currentAnnotation = localLayer.annotations?.find((c) => c.id === accessor);

  const setAnnotation = useCallback(
    (annotation: EventAnnotationConfig) => {
      if (annotation == null || isReadOnly) {
        return;
      }
      const newConfigs = [...(localLayer.annotations || [])];
      const existingIndex = newConfigs.findIndex((c) => c.id === accessor);
      if (existingIndex !== -1) {
        newConfigs[existingIndex] = annotation;
      } else {
        throw new Error(
          'should never happen because annotation is created before config panel is opened'
        );
      }

      const newState = updateLayer(localState, { ...localLayer, annotations: newConfigs }, index);

      setLocalState(newState); // keep track up updates for controls state
      setState(newState); // notify the rest of the world, but don't wait
    },
    [localLayer, localState, index, setState, accessor, isReadOnly]
  );

  const hideQueryBasedControls = isEsqlChart(frame.datasourceLayers);
  const [esqlColumns, setEsqlColumns] = useState<DatatableColumn[]>();

  const [currentDataView, setCurrentDataView] = useState<DataView>();

  useEffect(() => {
    if (hideQueryBasedControls) return;
    const updateDataView = async () => {
      let dataView: DataView | undefined;
      const availableIds = await props.dataViewsService.getIds();
      if (availableIds.includes(localLayer.indexPatternId)) {
        dataView = await props.dataViewsService.get(localLayer.indexPatternId);
      } else {
        const spec = frame.dataViews.indexPatterns[localLayer.indexPatternId]?.spec;
        if (spec) {
          dataView = await props.dataViewsService.create(spec);
        }
      }
      setCurrentDataView(dataView);
    };

    updateDataView();
  }, [
    hideQueryBasedControls,
    frame.dataViews.indexPatterns,
    localLayer.indexPatternId,
    props.dataViewsService,
  ]);

  const queryInputServices = useKibana<LensAppServices>().services;
  const { data, http, uiSettings } = queryInputServices;

  const projectRouting = useLensSelector(selectProjectRouting);
  const { esqlVariables, isApproximate = false } = props;
  // Read through a ref: columns do not depend on the time range, so changing it must not
  // refetch. The range is only needed to bind ?_tstart/?_tend if the query uses them.
  const timeRangeRef = useRef({ from: frame.absDateRange.fromDate, to: frame.absDateRange.toDate });
  timeRangeRef.current = { from: frame.absDateRange.fromDate, to: frame.absDateRange.toDate };
  const fetchColumns = useCallback(
    async (query: AggregateQuery, abortSignal: AbortSignal) => {
      // The time field is resolved first: TBUCKET queries fail to run without a time filter on it
      const timeField = await getESQLTimeField({ query: query.esql, http, projectRouting });
      const columns = await getESQLQueryColumns({
        esqlQuery: query.esql,
        search: data.search.search,
        signal: abortSignal,
        timeRange: timeRangeRef.current,
        filter: getTimeRangeFilter({
          timeRange: timeRangeRef.current,
          timeFieldName: timeField,
          uiSettings,
        }),
        variables: esqlVariables,
        includeColumnMetadata: true,
        // The routing the time field was resolved with: the picker can change in between
        projectRouting,
      });
      return { columns, timeField };
    },
    [data.search.search, http, uiSettings, esqlVariables, projectRouting]
  );

  const ignoreGlobalFilters = Boolean(localLayer.ignoreGlobalFilters);
  const fetchResults = useCallback(
    (query: AggregateQuery, abortController: AbortController) =>
      getGridAttrs(
        query,
        data,
        http,
        uiSettings,
        abortController,
        esqlVariables,
        isApproximate,
        ignoreGlobalFilters,
        projectRouting
      ),
    [data, http, uiSettings, esqlVariables, isApproximate, ignoreGlobalFilters, projectRouting]
  );

  if (!currentAnnotation) {
    throw new Error('Annotation not found... this should never happen!');
  }

  // An ES|QL annotation needs no data view, so it does not wait for one to load.
  return currentDataView || hideQueryBasedControls || isEsqlAnnotationConfig(currentAnnotation) ? (
    <div className="lnsIndexPatternDimensionEditor--padded">
      {isReadOnly && (
        <>
          <EuiCallOut
            size="s"
            iconType="lock"
            data-test-subj="lnsXY-annotation-managed-callout"
            title={i18n.translate('xpack.lens.xyChart.annotation.managedGroupTitle', {
              defaultMessage: 'Elastic manages this annotation',
            })}
          >
            {i18n.translate('xpack.lens.xyChart.annotation.managedGroupDescription', {
              defaultMessage: 'Unlink the layer from the library to make an editable copy.',
            })}
          </EuiCallOut>
          <EuiSpacer size="m" />
        </>
      )}
      {/* A disabled fieldset turns off every control of the editor at once */}
      <fieldset disabled={isReadOnly} css={{ border: 'none', margin: 0, padding: 0, minWidth: 0 }}>
        <AnnotationEditorControls
          annotation={currentAnnotation}
          onAnnotationChange={(newAnnotation) => setAnnotation(newAnnotation)}
          dataView={currentDataView}
          hideQueryBasedControls={hideQueryBasedControls}
          // ES|QL annotations work on any chart, and library groups hold them too
          esql={{
            columns: esqlColumns ?? [],
            isLoadingColumns: esqlColumns === undefined,
            renderControls: (annotation, onChange) => (
              <EsqlAnnotationControls
                key={annotation.id}
                annotation={annotation}
                onChange={onChange}
                fetchColumns={fetchColumns}
                onColumnsChange={setEsqlColumns}
                fetchResults={fetchResults}
                isApproximate={isApproximate}
                isReadOnly={isReadOnly}
              />
            ),
          }}
          getDefaultRangeEnd={(rangeStart) =>
            getEndTimestamp(
              props.datatableUtilities,
              rangeStart,
              frame,
              localState.layers.filter(isDataLayer)
            )
          }
          queryInputServices={queryInputServices}
          calendarClassName={DONT_CLOSE_DIMENSION_CONTAINER_ON_CLICK_CLASS}
          appName={LENS_APP_NAME}
        />
      </fieldset>
    </div>
  ) : null;
};

const getEndTimestamp = (
  datatableUtilities: DatatableUtilitiesService,
  startTime: string,
  { activeData, absDateRange }: FramePublicAPI,
  dataLayers: XYDataLayerConfig[]
) => {
  const startTimeNumber = moment(startTime).valueOf();
  const dateRangeFraction =
    (moment(absDateRange.toDate).valueOf() - moment(absDateRange.fromDate).valueOf()) * 0.1;
  const fallbackValue = moment(startTimeNumber + dateRangeFraction).toISOString();
  const dataLayersId = dataLayers.map(({ layerId }) => layerId);
  if (
    !dataLayersId.length ||
    !activeData ||
    Object.entries(activeData)
      .filter(([key]) => dataLayersId.includes(key))
      .every(([, { rows }]) => !rows || !rows.length)
  ) {
    return fallbackValue;
  }
  const xColumn = activeData?.[dataLayersId[0]].columns.find(
    (column) => column.id === dataLayers[0].xAccessor
  );
  if (!xColumn) {
    return fallbackValue;
  }

  const dateInterval = datatableUtilities.getDateHistogramMeta(xColumn)?.interval;
  if (!dateInterval) return fallbackValue;
  const intervalDuration = search.aggs.parseInterval(dateInterval);
  if (!intervalDuration) return fallbackValue;
  return moment(startTimeNumber + 3 * intervalDuration.as('milliseconds')).toISOString();
};
