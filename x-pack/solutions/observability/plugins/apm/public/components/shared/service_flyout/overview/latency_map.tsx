/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import { HostLoadedLatencyMap, LatencyMap } from '@kbn/trace-latency-map';
import type { LatencyMapSelection, RunEsql, TraceSource } from '@kbn/trace-latency-map';
import React, { useCallback, useMemo } from 'react';
import { getApmInternalServices } from '../../../../plugin';
import { createTracesLatencyMapLoader } from '../../../app/top_traces_overview/latency_map/traces_latency_map_loader';
import { getTimeZone } from '../../charts/helper/timezone';
import { environmentEsqlCondition } from '../../latency_map_filters';
import { useServiceFlyoutContext } from '../service_flyout_context';

/** Transaction metrics tell time apart by the minute: a column is never narrower. */
const TIME_RESOLUTION_MS = 60_000;

/** The requests of an unprocessed OTel service: the spans its callers wait on. */
const OTEL_REQUEST_CONDITION = 'kind IN ("Server", "Consumer")';

interface ServiceFlyoutLatencyMapProps {
  selection?: LatencyMapSelection;
  failedOnly: boolean;
  onSelectionChange: (selection: LatencyMapSelection | undefined) => void;
  onFailedOnlyChange: (failedOnly: boolean) => void;
}

/**
 * The latency map of the flyout's service: its transactions of the selected type, from the
 * APM routes over the transaction metrics. An unprocessed OTel service has no metrics, so
 * its map is built from the trace documents.
 */
export function ServiceFlyoutLatencyMap(props: ServiceFlyoutLatencyMapProps) {
  const { capabilities } = useServiceFlyoutContext();
  return capabilities.schema === 'otel' ? (
    <ServiceDocumentsLatencyMap {...props} />
  ) : (
    <ServiceMetricsLatencyMap {...props} />
  );
}

const useMapProps = ({
  selection,
  failedOnly,
  onSelectionChange,
  onFailedOnlyChange,
}: ServiceFlyoutLatencyMapProps) => {
  const {
    deps: { core },
  } = useServiceFlyoutContext();
  const timeZone = getTimeZone(core.uiSettings);
  return {
    unit: 'transactions' as const,
    selection,
    failedOnly,
    onFailedOnlyChange,
    onSelectionCommit: onSelectionChange,
    timeZone: timeZone === 'local' ? undefined : timeZone,
    'data-test-subj': 'serviceFlyoutLatencyMap',
  };
};

function ServiceMetricsLatencyMap(props: ServiceFlyoutLatencyMapProps) {
  const {
    service,
    filters: { environment, start, end, transactionType, refreshToken },
  } = useServiceFlyoutContext();
  const { callApmApi } = getApmInternalServices();
  const mapProps = useMapProps(props);
  const serviceName = service.name;

  const source = useMemo<TraceSource>(
    () => ({
      timeRange: { from: start, to: end },
      contextKey: JSON.stringify({ serviceName, transactionType, environment, refreshToken }),
    }),
    [start, end, serviceName, transactionType, environment, refreshToken]
  );
  const loader = useMemo(
    () =>
      createTracesLatencyMapLoader({
        callApmApi,
        environment,
        kuery: '',
        serviceName,
        transactionType,
      }),
    [callApmApi, environment, serviceName, transactionType]
  );

  return (
    <HostLoadedLatencyMap
      {...mapProps}
      source={source}
      loader={loader}
      timeResolutionMs={TIME_RESOLUTION_MS}
    />
  );
}

function ServiceDocumentsLatencyMap(props: ServiceFlyoutLatencyMapProps) {
  const {
    deps: { data },
    service,
    indices,
    filters: { environment, start, end, refreshToken },
  } = useServiceFlyoutContext();
  const mapProps = useMapProps(props);

  const runEsql = useCallback<RunEsql>(
    async (query, options) => {
      const { rawResponse } = await data.search.esql(
        { query },
        {
          abortSignal: options?.signal,
          executionContext: { type: 'application', name: 'apm_service_flyout_latency_map' },
        }
      );
      return rawResponse;
    },
    [data]
  );

  const indexPattern = [indices?.transaction, indices?.span].filter(Boolean).join(',');
  const source = useMemo<TraceSource>(
    () => ({
      timeRange: { from: start, to: end },
      ...(indexPattern ? { indexPattern } : {}),
      contextKey: String(refreshToken),
    }),
    [start, end, indexPattern, refreshToken]
  );
  const environmentCondition = environmentEsqlCondition(environment);
  const mapFilters = useMemo(
    () => [OTEL_REQUEST_CONDITION, ...(environmentCondition ? [environmentCondition] : [])],
    [environmentCondition]
  );

  return (
    <LatencyMap
      {...mapProps}
      source={source}
      runEsql={runEsql}
      selectionCondition={`service.name == ${escapeStringValue(service.name)}`}
      mapFilters={mapFilters}
    />
  );
}
