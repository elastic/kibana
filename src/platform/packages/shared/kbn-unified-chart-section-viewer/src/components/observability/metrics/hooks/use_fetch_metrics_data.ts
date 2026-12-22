/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import useAsyncFn from 'react-use/lib/useAsyncFn';
import useLatest from 'react-use/lib/useLatest';
import { useEffect, useMemo } from 'react';
import type { ChartSectionProps } from '@kbn/unified-histogram/types';
import { buildJoinedFilter, buildMetricsInfoQuery, escapeStringValue } from '@kbn/esql-utils';
import { getFieldIconType } from '@kbn/field-utils';
import type { Dimension, MetricsESQLResponse, MetricsInfo, ParsedMetrics } from '../../../../types';
import { useTelemetry } from '../../../../context/ebt_telemetry_context';
import { useChartSectionInspector } from '../../../../context/chart_section_inspector';
import { executeEsqlQuery } from '../utils/execute_esql_query';
import { parseMetricsWithTelemetry } from '../utils/parse_metrics_response_with_telemetry';
import { getEsqlQuery } from '../utils/get_esql_query';
import {
  MetricsExecutionContextAction,
  MetricsExecutionContextName,
} from '../utils/execution_context_enums';
import { useReportChartSectionError } from '../../../chart/hooks/use_report_chart_section_error';
import { buildEsqlQueryFailureEvent } from '../telemetry/build_esql_query_failure_event';

/** METRICS_INFO warns when Elasticsearch narrows the lookup. The bracketed value is the interval. */
const TIME_RANGE_LIMIT_WARNING =
  /METRICS_INFO and TS_INFO are limited to the most recent \[([^\]]+)\]/;

/**
 * Fetches METRICS_INFO when in Metrics Experience (non-transformational ES|QL, chart visible).
 * When selectedDimensionNames is non-empty, refetches with a WHERE filter so only
 * metrics that have all of the selected dimensions are returned.
 * Returns loading state, error, and parsed metrics info for the grid.
 */
export function useFetchMetricsData({
  fetchParams,
  services,
  isComponentVisible,
  selectedDimensionNames,
  profileId,
}: {
  fetchParams: ChartSectionProps['fetchParams'];
  services: ChartSectionProps['services'];
  isComponentVisible: boolean;
  selectedDimensionNames?: Dimension[];
  /** Forwarded as `profile_id` APM label on captured errors. */
  profileId: string;
}): MetricsInfo {
  const { trackMetricsInfo, trackEsqlQueryFailure } = useTelemetry();
  const { requestAdapter } = useChartSectionInspector();
  const reportError = useReportChartSectionError();
  const esql = getEsqlQuery(fetchParams.query);

  // Pre-fetch defense against dimensions the active stream does not map.
  // Pushing a field name that is not in the dataView into the
  // `WHERE TO_STRING(field) IS NOT NULL` clause breaks the query and surfaces
  // "Unable to load visualization". The post-fetch state wipe (against
  // `allDimensions`) lives in `MetricsExperienceGrid` via `useDimensionsWipe`.
  const appliedDimensions = useMemo(() => {
    if (!selectedDimensionNames?.length || !fetchParams.columnsMap) {
      return selectedDimensionNames;
    }
    return selectedDimensionNames.filter(
      (dimension) => fetchParams.columnsMap![dimension.name] != null
    );
  }, [selectedDimensionNames, fetchParams.columnsMap]);

  const appliedDimensionNames = useMemo(
    () => appliedDimensions?.map((dimension) => dimension.name),
    [appliedDimensions]
  );

  const metricsInfoQuery = useMemo(() => {
    // `dimension_fields` is the multivalue column returned by METRICS_INFO; this
    // caller owns that response-schema knowledge, so it builds the post-filter
    // (AND = metric must declare every selected dimension) and passes it in.
    const declaredDimensionFilter = buildJoinedFilter(
      appliedDimensionNames,
      (dimension) => `MV_CONTAINS(dimension_fields, ${escapeStringValue(dimension)})`
    );
    return buildMetricsInfoQuery(esql, appliedDimensionNames, declaredDimensionFilter);
  }, [esql, appliedDimensionNames]);

  // Read inside the error effect without keying it on the query, so only a
  // freshly landed error triggers a report.
  const metricsInfoQueryRef = useLatest(metricsInfoQuery);
  // Snapshot at execution time so consumers can key on the inputs that produced the landed items.
  const fetchParamsRef = useLatest(fetchParams);

  const shouldFetch = isComponentVisible && !!metricsInfoQuery;

  const [{ value, error, loading }, executeFetch] = useAsyncFn(
    async (
      signal: AbortSignal
    ): Promise<
      | (ParsedMetrics & {
          activeDimensions: Dimension[];
          loadedFetchParams: ChartSectionProps['fetchParams'];
          timeRangeLimitPeriod?: string;
        })
      | null
    > => {
      const loadedFetchParams = fetchParamsRef.current;
      requestAdapter.reset();
      const { documents, warning } = await executeEsqlQuery<MetricsESQLResponse>({
        esqlQuery: metricsInfoQuery,
        search: services.data.search,
        sessionId: fetchParams.searchSessionId,
        signal,
        timeFieldName: fetchParams.dataSource?.timeFieldName,
        timeRange: fetchParams.timeRange,
        filters: fetchParams.filters ?? [],
        variables: fetchParams.esqlVariables,
        uiSettings: services.uiSettings,
        profileId,
        inspector: {
          adapter: requestAdapter,
          title: 'Grid of metrics',
          description: 'This request queries Elasticsearch to fetch metrics info for the grid.',
        },
      });

      const getFieldType = (name: string) => {
        const column = fetchParams.columnsMap?.[name];
        return column ? getFieldIconType({ name, type: column.meta.type }) : undefined;
      };

      const parsed = parseMetricsWithTelemetry(documents, getFieldType);
      const timeRangeLimitPeriod = warning
        ? TIME_RANGE_LIMIT_WARNING.exec(warning)?.[1]
        : undefined;

      if (!signal.aborted) {
        trackMetricsInfo(parsed.telemetry);
      }

      return {
        metricItems: parsed.metricItems,
        allDimensions: [...parsed.allDimensions].sort((a, b) => a.name.localeCompare(b.name)),
        activeDimensions: appliedDimensions ?? [],
        loadedFetchParams,
        timeRangeLimitPeriod,
      };
    },
    [
      metricsInfoQuery,
      requestAdapter,
      fetchParams.dataSource,
      fetchParams.columnsMap,
      fetchParams.timeRange,
      fetchParams.searchSessionId,
      fetchParams.filters,
      fetchParams.esqlVariables,
      services.data.search,
      services.uiSettings,
      trackMetricsInfo,
      appliedDimensions,
      profileId,
    ]
  );

  useEffect(() => {
    if (!shouldFetch) {
      return;
    }
    const abortController = new AbortController();
    executeFetch(abortController.signal);
    return () => {
      abortController.abort();
    };
  }, [
    shouldFetch,
    fetchParams.dataSource,
    fetchParams.timeRange,
    fetchParams.abortController,
    fetchParams.filters,
    fetchParams.esqlVariables,
    executeFetch,
  ]);

  // Report every distinct landed fetch error. Repeated failures are a
  // monitoring signal (something is broken right now), so we deliberately do
  // not de-dupe at the source - rate-limiting / sampling belongs in APM.
  // `useAsyncFn` produces a single error reference per failed run, so the
  // effect only fires once per failure landing.
  useEffect(() => {
    if (!error) {
      return;
    }
    reportError({
      error,
      source: 'useFetchMetricsData',
      labels: {
        page: `metrics_${MetricsExecutionContextAction.FETCH}_${MetricsExecutionContextName.METRICS_INFO}`,
        profile_id: profileId,
      },
    });

    // EBT counterpart of the APM report above: powers the failure-rate
    // dashboards, which need the ES error type and category as queryable
    // fields rather than APM labels. The query is read through a ref so a
    // rebuilt query cannot re-report an error that already landed.
    const failureEvent = buildEsqlQueryFailureEvent({
      error,
      esqlQuery: metricsInfoQueryRef.current,
    });
    if (failureEvent) {
      trackEsqlQueryFailure(failureEvent);
    }
  }, [error, profileId, reportError, metricsInfoQueryRef, trackEsqlQueryFailure]);

  const isInitialState = !loading && !value && !error;
  const isPendingResponse = isComponentVisible && isInitialState;

  return {
    loading: loading || isPendingResponse,
    error: error ?? null,
    metricItems: value?.metricItems ?? [],
    allDimensions: value?.allDimensions ?? [],
    activeDimensions: value?.activeDimensions ?? [],
    loadedFetchParams: value?.loadedFetchParams,
    timeRangeLimitPeriod: value?.timeRangeLimitPeriod,
  };
}
