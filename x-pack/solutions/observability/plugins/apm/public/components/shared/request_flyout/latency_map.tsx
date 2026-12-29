/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import { LatencyMap } from '@kbn/trace-latency-map';
import type { LatencyMapSelection, RunEsql, TraceSource } from '@kbn/trace-latency-map';
import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import {
  ENVIRONMENT_ALL_VALUE,
  ENVIRONMENT_NOT_DEFINED_VALUE,
} from '../../../../common/environment_filter_values';
import { mergeKueries } from '../../../../common/utils/kuery_utils';
import { getTimeZone } from '../charts/helper/timezone';
import { useApmPluginContext } from '../../../context/apm_plugin/use_apm_plugin_context';
import { useAdHocApmDataView } from '../../../hooks/use_adhoc_apm_data_view';
import { RequestFlyoutContextProvider, useRequestFlyoutContext } from './request_flyout_context';
import type { RequestFlyoutFilters } from './request_flyout_context';

/** The map counts durations in nanoseconds. Exit spans store them in microseconds. */
const NS_PER_US = 1000;

/** The KQL of a latency map filter. Empty when the map narrows nothing. */
export const latencyMapSelectionKuery = (
  selection: LatencyMapSelection | undefined,
  failedOnly: boolean
): string => {
  const duration = selection
    ? [
        `span.duration.us >= ${Math.floor(selection.minDuration / NS_PER_US)}`,
        `span.duration.us < ${Math.ceil(selection.maxDuration / NS_PER_US)}`,
      ]
    : [];
  const outcome = failedOnly || selection?.failedOnly ? ['event.outcome : "failure"'] : [];
  return [...duration, ...outcome].join(' and ');
};

interface RequestFlyoutMapSelection {
  /** The flyout window the map draws. A selection narrows the tables, not the map. */
  baseFilters: RequestFlyoutFilters;
  selection?: LatencyMapSelection;
  setSelection: (selection: LatencyMapSelection | undefined) => void;
  failedOnly: boolean;
  setFailedOnly: (failedOnly: boolean) => void;
  clear: () => void;
}

const RequestFlyoutMapSelectionContext = createContext<RequestFlyoutMapSelection | null>(null);

/**
 * Publishes a latency map selection as the flyout's time range and kuery, so the tables and the
 * child flyouts follow it without each one learning about the map.
 */
export function RequestFlyoutMapSelectionProvider({ children }: { children: React.ReactNode }) {
  const parent = useRequestFlyoutContext();
  const [selection, setSelection] = useState<LatencyMapSelection | undefined>();
  const [failedOnly, setFailedOnly] = useState(false);

  const value = useMemo<RequestFlyoutMapSelection>(
    () => ({
      baseFilters: parent.filters,
      selection,
      setSelection,
      failedOnly,
      setFailedOnly,
      clear: () => {
        setSelection(undefined);
        setFailedOnly(false);
      },
    }),
    [parent.filters, selection, failedOnly]
  );

  const narrowed = useMemo(() => {
    const kuery = mergeKueries([
      parent.filters.kuery ?? '',
      latencyMapSelectionKuery(selection, failedOnly),
    ]);
    return {
      ...parent,
      filters: {
        ...(selection
          ? {
              ...parent.filters,
              start: selection.from,
              end: selection.to,
              rangeFrom: selection.from,
              rangeTo: selection.to,
            }
          : parent.filters),
        ...(kuery ? { kuery } : {}),
      },
    };
  }, [parent, selection, failedOnly]);

  return (
    <RequestFlyoutMapSelectionContext.Provider value={value}>
      <RequestFlyoutContextProvider value={narrowed}>{children}</RequestFlyoutContextProvider>
    </RequestFlyoutMapSelectionContext.Provider>
  );
}

export function useRequestFlyoutMapSelection(): RequestFlyoutMapSelection | null {
  return useContext(RequestFlyoutMapSelectionContext);
}

const DESTINATION_RESOURCE_FIELD = 'span.destination.service.resource';

/** The connection's calls: its source service and the destination resources it exits to. */
export const connectionSelectionCondition = (
  sourceServiceName: string,
  dependencies: string[]
): string | undefined => {
  if (dependencies.length === 0) {
    return undefined;
  }

  const service = `service.name == ${escapeStringValue(sourceServiceName)}`;
  const resources =
    dependencies.length === 1
      ? `${DESTINATION_RESOURCE_FIELD} == ${escapeStringValue(dependencies[0])}`
      : `${DESTINATION_RESOURCE_FIELD} IN (${dependencies.map(escapeStringValue).join(', ')})`;

  return `${service} AND ${resources}`;
};

/** Span documents of the flyout's environment. The selection condition does not repeat these. */
export const connectionMapFilters = (environment: string): string[] => {
  const filters = ['processor.event == "span"'];

  if (!environment || environment === ENVIRONMENT_ALL_VALUE) {
    return filters;
  }

  if (environment === ENVIRONMENT_NOT_DEFINED_VALUE) {
    filters.push(
      `(service.environment == ${escapeStringValue(
        ENVIRONMENT_NOT_DEFINED_VALUE
      )} OR service.environment IS NULL)`
    );
    return filters;
  }

  filters.push(`service.environment == ${escapeStringValue(environment)}`);
  return filters;
};

/** The latency map of one service-map edge: that connection's exit spans. */
export function RequestFlyoutLatencyMap() {
  const { connection, filters } = useRequestFlyoutContext();
  const mapSelection = useRequestFlyoutMapSelection();
  const { data, core } = useApmPluginContext();
  const { apmIndices } = useAdHocApmDataView();
  const { environment, start, end } = mapSelection?.baseFilters ?? filters;
  const selectionCondition = connectionSelectionCondition(
    connection.sourceServiceName,
    connection.dependencies
  );
  const timeZone = getTimeZone(core.uiSettings);

  const runEsql = useCallback<RunEsql>(
    async (query, options) => {
      const { rawResponse } = await data.search.esql(
        { query },
        {
          abortSignal: options?.signal,
          executionContext: { type: 'application', name: 'apm_request_flyout_latency_map' },
        }
      );
      return rawResponse;
    },
    [data]
  );

  const source = useMemo<TraceSource>(
    () => ({
      timeRange: { from: start, to: end },
      filters: connectionMapFilters(environment),
      ...(apmIndices?.span ? { indexPattern: apmIndices.span } : {}),
    }),
    [start, end, environment, apmIndices?.span]
  );

  if (!selectionCondition) {
    return null;
  }

  return (
    <LatencyMap
      source={source}
      runEsql={runEsql}
      unit="spans"
      selectionCondition={selectionCondition}
      selection={mapSelection?.selection}
      failedOnly={mapSelection?.failedOnly ?? false}
      onFailedOnlyChange={(next) => mapSelection?.setFailedOnly(next)}
      onSelectionCommit={(next) => mapSelection?.setSelection(next)}
      timeZone={timeZone === 'local' ? undefined : timeZone}
      data-test-subj="requestFlyoutLatencyMap"
    />
  );
}
