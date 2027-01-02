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
import { useTimeRangeId } from '../../../context/time_range_id/use_time_range_id';
import { useAdHocApmDataView } from '../../../hooks/use_adhoc_apm_data_view';
import {
  NS_PER_US,
  clipSelectionToRange,
  isSelectionInRange,
} from '../../app/top_traces_overview/latency_map/latency_map_query';
import type { LatencyMapState } from '../../app/top_traces_overview/latency_map/latency_map_query';
import { RequestFlyoutContextProvider, useRequestFlyoutContext } from './request_flyout_context';
import type { RequestFlyoutFilters } from './request_flyout_context';

/** The KQL of a latency map filter. Empty when the map narrows nothing. */
export const latencyMapSelectionKuery = (
  selection: LatencyMapSelection | undefined,
  failedOnly: boolean
): string => {
  const duration = selection
    ? [
        `span.duration.us >= ${Math.ceil(selection.minDuration / NS_PER_US)}`,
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
  /** For `inheritedSelection` of a nested provider. Keeps its identity until the user changes it. */
  state: LatencyMapState;
}

const RequestFlyoutMapSelectionContext = createContext<RequestFlyoutMapSelection | null>(null);

/**
 * Publishes a latency map selection as the flyout's time range and kuery, so the tables and the
 * child flyouts follow it without each one learning about the map.
 */
export function RequestFlyoutMapSelectionProvider({
  children,
  resetKey,
  inheritedSelection,
}: {
  children: React.ReactNode;
  /** Changing this drops the selection. The direction switch passes its child flyout key. */
  resetKey?: string;
  /**
   * The `state` of the flyout this one was opened from. This flyout starts from it and follows its
   * later changes. The user can still change or clear the selection here, on this flyout's map.
   */
  inheritedSelection?: LatencyMapState;
}) {
  const parent = useRequestFlyoutContext();
  const [selection, setSelection] = useState<LatencyMapSelection | undefined>(
    inheritedSelection?.selection
  );
  const [failedOnly, setFailedOnly] = useState(inheritedSelection?.failedOnly ?? false);
  const [trackedKey, setTrackedKey] = useState(resetKey);
  const [trackedInherited, setTrackedInherited] = useState(inheritedSelection);
  const reset = resetKey !== trackedKey || inheritedSelection !== trackedInherited;
  if (reset) {
    setTrackedKey(resetKey);
    setTrackedInherited(inheritedSelection);
    setSelection(inheritedSelection?.selection);
    setFailedOnly(inheritedSelection?.failedOnly ?? false);
  } else if (
    selection &&
    !isSelectionInRange(selection, { start: parent.filters.start, end: parent.filters.end })
  ) {
    setSelection(undefined);
  }

  const activeFailedOnly = reset ? false : failedOnly;
  const { start, end } = parent.filters;
  const activeSelection = useMemo(() => {
    if (reset || !selection || !isSelectionInRange(selection, { start, end })) {
      return undefined;
    }
    return clipSelectionToRange(selection, { start, end });
  }, [reset, selection, start, end]);

  // The selection as drawn, not clipped: clipping makes a new one each time the range moves.
  const state = useMemo<LatencyMapState>(
    () => ({ selection, failedOnly }),
    [selection, failedOnly]
  );

  const value = useMemo<RequestFlyoutMapSelection>(
    () => ({
      baseFilters: parent.filters,
      selection: activeSelection,
      setSelection,
      failedOnly: activeFailedOnly,
      setFailedOnly,
      clear: () => {
        setSelection(undefined);
        setFailedOnly(false);
      },
      state,
    }),
    [parent.filters, activeSelection, activeFailedOnly, state]
  );

  const narrowed = useMemo(() => {
    const kuery = mergeKueries([
      parent.filters.kuery ?? '',
      latencyMapSelectionKuery(activeSelection, activeFailedOnly),
    ]);
    return {
      ...parent,
      filters: {
        ...(activeSelection
          ? {
              ...parent.filters,
              start: activeSelection.from,
              end: activeSelection.to,
              rangeFrom: activeSelection.from,
              rangeTo: activeSelection.to,
            }
          : parent.filters),
        ...(kuery ? { kuery } : {}),
      },
    };
  }, [parent, activeSelection, activeFailedOnly]);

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

/** The connection's calls: its source services and the destination resources they exit to. */
export const connectionSelectionCondition = (
  sourceServiceName: string,
  dependencies: string[],
  /** Every caller of a service group. One edge passes nothing and uses `sourceServiceName`. */
  serviceNames?: string[]
): string | undefined => {
  if (dependencies.length === 0) {
    return undefined;
  }

  const services = serviceNames?.length ? serviceNames : [sourceServiceName];
  const service =
    services.length === 1
      ? `service.name == ${escapeStringValue(services[0])}`
      : `service.name IN (${services.map(escapeStringValue).join(', ')})`;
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

/** The latency map of one edge, or of the calls behind a service group. */
export function RequestFlyoutLatencyMap() {
  const { connection, filters } = useRequestFlyoutContext();
  const mapSelection = useRequestFlyoutMapSelection();
  const { data, core } = useApmPluginContext();
  const { apmIndices } = useAdHocApmDataView();
  const { environment, start, end } = mapSelection?.baseFilters ?? filters;
  const selectionCondition = connectionSelectionCondition(
    connection.sourceServiceName,
    connection.dependencies,
    connection.serviceNames
  );
  const timeZone = getTimeZone(core.uiSettings);
  // Refresh and auto-refresh bump this without moving an absolute time range.
  const { timeRangeId } = useTimeRangeId();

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
      contextKey: String(timeRangeId),
    }),
    [start, end, environment, apmIndices?.span, timeRangeId]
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
