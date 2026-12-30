/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiCallOut,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingChart,
  EuiPanel,
  useEuiTheme,
} from '@elastic/eui';
import dateMath from '@kbn/datemath';
import type { AggregateQuery, TimeRange } from '@kbn/es-query';
import { DataViewField, type DataView } from '@kbn/data-views-plugin/common';
import { EsqlSource } from '@kbn/data-source';
import type { BrushTriggerEvent } from '@kbn/charts-plugin/public';
import type { UnifiedHistogramFetchParamsExternal } from '@kbn/unified-histogram';
import {
  useUnifiedHistogram,
  UnifiedHistogramChart,
  UnifiedBreakdownFieldSelector,
} from '@kbn/unified-histogram';
import type { EpisodesFilterState } from '@kbn/alerting-v2-common-queries';
import { useEpisodesHistogramQuery } from '@kbn/alerting-v2-episodes-ui/hooks/use_episodes_histogram_query';
import { useSpaceId } from '@kbn/alerting-v2-episodes-ui/hooks/use_space_id';
import { buildEpisodesHistogramQuery } from '@kbn/alerting-v2-episodes-ui/queries/episodes_query';
import { computeBucketInterval } from '@kbn/alerting-v2-episodes-ui/utils/histogram_utils';
import { HISTOGRAM_BREAKDOWN_COLUMNS } from '@kbn/alerting-v2-episodes-ui/constants';
import { buildModifiedVisAttributes } from '@kbn/alerting-v2-episodes-ui/utils/episodes_color_mapping';
import type { ApplicationStart, CoreStart, IUiSettingsClient } from '@kbn/core/public';
import type { ChartsPluginStart } from '@kbn/charts-plugin/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { DataViewsPublicPluginStart } from '@kbn/data-views-plugin/public';
import type { ExpressionsStart } from '@kbn/expressions-plugin/public';
import type { FieldFormatsStart } from '@kbn/field-formats-plugin/public';
import type { HttpStart } from '@kbn/core-http-browser';
import type { LensPublicStart } from '@kbn/lens-plugin/public';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';
import type { Storage } from '@kbn/kibana-utils-plugin/public';
import type { UiActionsStart } from '@kbn/ui-actions-plugin/public';
import { hasFetchError } from '@kbn/alerting-v2-episodes-ui/utils/should_swallow_fetch_error';
import { EpisodesFetchErrorCallOut } from '@kbn/alerting-v2-episodes-ui/components/episodes_fetch_error_callout';
import { EPISODES_HISTOGRAM_CAP_WARNING, EPISODES_HISTOGRAM_QUERY_ERROR } from '../../translations';

interface EpisodesHistogramServices {
  application: ApplicationStart;
  charts: ChartsPluginStart;
  data: DataPublicPluginStart;
  dataViews: DataViewsPublicPluginStart;
  expressions: ExpressionsStart;
  fieldFormats: FieldFormatsStart;
  http: HttpStart;
  notifications?: CoreStart['notifications'];
  lens: LensPublicStart;
  spaces: SpacesPluginStart;
  storage: Storage;
  uiActions: UiActionsStart;
  uiSettings: IUiSettingsClient;
}

export interface EpisodesHistogramProps {
  services: EpisodesHistogramServices;
  dataView: DataView | undefined;
  filterState: EpisodesFilterState;
  timeRange: TimeRange;
  onTimeRangeChange: (timeRange: TimeRange) => void;
  breakdownField?: string;
  onBreakdownFieldChange: (field: string | undefined) => void;
}

const autoInterval = (timeRange: TimeRange): string => {
  const startMs = dateMath.parse(timeRange.from)?.valueOf() ?? Date.now() - 86_400_000;
  const endMs = dateMath.parse(timeRange.to, { roundUp: true })?.valueOf() ?? Date.now();
  return computeBucketInterval(startMs, endMs);
};

export const EpisodesHistogram = ({
  services,
  dataView,
  filterState,
  timeRange,
  onTimeRangeChange,
  breakdownField,
  onBreakdownFieldChange,
}: EpisodesHistogramProps) => {
  const { euiTheme } = useEuiTheme();
  const spaceId = useSpaceId(services.spaces);
  const histogramSessionId = useMemo(() => `alerting_v2_histogram_${Date.now()}`, []);
  // Lens treats a present `abortController` prop as owned. Unified histogram always
  // forwards the prop, so an undefined value crashes the embeddable before it draws.
  const abortController = useMemo(() => new AbortController(), []);
  const [bucketInterval, setBucketInterval] = useState(() => autoInterval(timeRange));
  const prevTimeRange = useRef(timeRange);

  useEffect(() => {
    if (prevTimeRange.current !== timeRange) {
      setBucketInterval(autoInterval(timeRange));
      prevTimeRange.current = timeRange;
    }
  }, [timeRange]);

  const {
    table,
    isLoading: isDataLoading,
    isCapHit,
    error,
    sourceErrors,
    refetch,
  } = useEpisodesHistogramQuery({
    services: {
      expressions: services.expressions,
      spaces: services.spaces,
      http: services.http,
      notifications: services.notifications,
    },
    filterState,
    timeRange,
    bucketInterval,
    breakdownField,
  });

  const unifiedHistogramServices = useMemo(
    () => ({
      data: services.data,
      uiActions: services.uiActions,
      uiSettings: services.uiSettings,
      fieldFormats: services.fieldFormats,
      lens: services.lens,
      storage: services.storage,
      expressions: services.expressions,
      capabilities: services.application.capabilities,
      dataViews: services.dataViews,
    }),
    [
      services.data,
      services.uiActions,
      services.uiSettings,
      services.fieldFormats,
      services.lens,
      services.storage,
      services.expressions,
      services.application.capabilities,
      services.dataViews,
    ]
  );

  const onBrushEnd = useCallback(
    (brushData: BrushTriggerEvent['data']) => {
      const { range } = brushData;
      if (Array.isArray(range)) {
        onTimeRangeChange({
          from: new Date(range[0]).toISOString(),
          to: new Date(range[1]).toISOString(),
        });
      }
    },
    [onTimeRangeChange]
  );

  const onTimeIntervalChange = useCallback((interval?: string) => {
    // 'auto' means "let the chart decide" — skip to keep our computed interval
    if (interval && interval !== 'auto') setBucketInterval(interval);
  }, []);

  const esqlQuery = useMemo<AggregateQuery>(
    () => ({
      esql: buildEpisodesHistogramQuery(spaceId, filterState, breakdownField).print('basic'),
    }),
    [spaceId, filterState, breakdownField]
  );

  const hasDataView = Boolean(dataView);
  const timeFieldName = dataView?.timeFieldName;
  const [esqlSource, setEsqlSource] = useState<EsqlSource>();
  useEffect(() => {
    if (!table || !hasDataView) return;
    let isCancelled = false;
    EsqlSource.create({
      query: esqlQuery.esql,
      timeFieldName,
      resultColumns: table.columns,
    }).then((source) => {
      if (!isCancelled) setEsqlSource(source.withColumns(table.columns));
    });
    return () => {
      isCancelled = true;
    };
  }, [esqlQuery, table, timeFieldName, hasDataView]);

  const { isInitialized, api, chartProps } = useUnifiedHistogram({
    services: unifiedHistogramServices,
    isChartLoading: isDataLoading || !dataView || !esqlSource,
    onBrushEnd,
    onTimeIntervalChange,
    withLensActions: false,
  });

  const getModifiedVisAttributes = useCallback(
    (
      attributes: Parameters<
        NonNullable<UnifiedHistogramFetchParamsExternal['getModifiedVisAttributes']>
      >[0]
    ) => buildModifiedVisAttributes(attributes, breakdownField, filterState, euiTheme.colors),
    [breakdownField, filterState, euiTheme.colors]
  );

  useEffect(() => {
    // the source is rebuilt asynchronously, so skip the render where it still has the previous columns
    if (!table || !esqlSource || esqlSource.resultColumns !== table.columns) return;
    api.fetch({
      requestAdapter: undefined,
      abortController,
      searchSessionId: histogramSessionId,
      dataSource: esqlSource,
      query: esqlQuery,
      table,
      breakdownField,
      timeInterval: bucketInterval,
      timeRange,
      filters: [],
      getModifiedVisAttributes,
    });
  }, [
    abortController,
    api,
    esqlSource,
    esqlQuery,
    histogramSessionId,
    table,
    breakdownField,
    bucketInterval,
    timeRange,
    getModifiedVisAttributes,
  ]);

  // Reconstruct a DataViewField from the column id so UnifiedBreakdownFieldSelector can show
  // the current selection. column.name holds the human-readable label used as DataViewField.name.
  const breakdownDataViewField = useMemo(() => {
    if (!breakdownField) return undefined;
    const col = HISTOGRAM_BREAKDOWN_COLUMNS.find((c) => c.id === breakdownField);
    if (!col) return undefined;
    return new DataViewField({
      name: col.name,
      type: col.meta.type,
      searchable: true,
      aggregatable: false,
    });
  }, [breakdownField]);

  const handleBreakdownFieldChange = useCallback(
    (field: DataViewField | undefined) => {
      // UnifiedBreakdownFieldSelector hands back a DataViewField whose .name is the display label
      // (e.g. 'Status'). Map it back to the column id (e.g. 'episode.status') for storage.
      const col = HISTOGRAM_BREAKDOWN_COLUMNS.find((c) => c.name === field?.name);
      onBreakdownFieldChange(col?.id);
    },
    [onBreakdownFieldChange]
  );

  const renderBreakdownSelector = useCallback(
    () =>
      esqlSource ? (
        <UnifiedBreakdownFieldSelector
          dataSource={esqlSource}
          breakdown={{ field: breakdownDataViewField }}
          esqlColumns={HISTOGRAM_BREAKDOWN_COLUMNS}
          onBreakdownFieldChange={handleBreakdownFieldChange}
        />
      ) : undefined,
    [esqlSource, breakdownDataViewField, handleBreakdownFieldChange]
  );

  return (
    <EuiPanel hasBorder paddingSize="xs" data-test-subj="episodesHistogramPanel">
      {hasFetchError(error, sourceErrors) && (
        <EpisodesFetchErrorCallOut
          title={EPISODES_HISTOGRAM_QUERY_ERROR}
          onRetry={refetch}
          data-test-subj="episodesHistogramError"
        />
      )}
      {/* Keep showing the chart when there is data to show, even with an error */}
      {(!error || table) && (
        <>
          {isCapHit && (
            <EuiCallOut
              announceOnMount
              title={EPISODES_HISTOGRAM_CAP_WARNING}
              color="warning"
              iconType="warning"
              size="s"
            />
          )}
          <EuiFlexGroup
            direction="column"
            gutterSize="none"
            css={css`
              height: 192px;
            `}
          >
            <EuiFlexItem>
              {isInitialized && chartProps ? (
                <UnifiedHistogramChart
                  {...chartProps}
                  renderToggleActions={renderBreakdownSelector}
                />
              ) : (
                <EuiFlexGroup
                  alignItems="center"
                  justifyContent="center"
                  css={css`
                    height: 100%;
                  `}
                >
                  <EuiFlexItem grow={false}>
                    <EuiLoadingChart size="xl" />
                  </EuiFlexItem>
                </EuiFlexGroup>
              )}
            </EuiFlexItem>
          </EuiFlexGroup>
        </>
      )}
    </EuiPanel>
  );
};
