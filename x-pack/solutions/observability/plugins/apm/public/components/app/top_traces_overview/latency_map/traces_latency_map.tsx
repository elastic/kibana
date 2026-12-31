/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiPanel } from '@elastic/eui';
import { HostLoadedLatencyMap } from '@kbn/trace-latency-map';
import type { LatencyMapSelection, TraceSource } from '@kbn/trace-latency-map';
import { useApmPluginContext } from '../../../../context/apm_plugin/use_apm_plugin_context';
import { useTimeRangeId } from '../../../../context/time_range_id/use_time_range_id';
import { callApmApi } from '../../../../services/rest/create_call_apm_api';
import { getTimeZone } from '../../../shared/charts/helper/timezone';
import { createTracesLatencyMapLoader } from './traces_latency_map_loader';

/** Transaction metrics tell time apart by the minute: a column is never narrower. */
const TIME_RESOLUTION_MS = 60_000;

export interface TracesLatencyMapProps {
  environment: string;
  kuery: string;
  /** The time range of the page, as ISO timestamps. */
  start: string;
  end: string;
  selection?: LatencyMapSelection;
  failedOnly: boolean;
  onSelectionChange: (selection: LatencyMapSelection | undefined) => void;
  onFailedOnlyChange: (failedOnly: boolean) => void;
  /** The trace groups are loading: the map's loading line runs while they follow it. */
  isUpdating: boolean;
}

/**
 * The latency map of the Traces page: every trace of the time range by when it ran and how
 * long it took, over the data of the trace groups table below it, which follows a selection.
 */
export function TracesLatencyMap({
  environment,
  kuery,
  start,
  end,
  selection,
  failedOnly,
  onSelectionChange,
  onFailedOnlyChange,
  isUpdating,
}: TracesLatencyMapProps) {
  const { core } = useApmPluginContext();
  const timeZone = getTimeZone(core.uiSettings);
  // Refresh and auto-refresh bump this without moving an absolute time range.
  const { timeRangeId } = useTimeRangeId();

  const source = useMemo<TraceSource>(
    () => ({
      timeRange: { from: start, to: end },
      // What the loader reads besides the time range: a change loads the map again.
      contextKey: JSON.stringify({ dataset: 'apm-traces', environment, kuery, timeRangeId }),
    }),
    [start, end, environment, kuery, timeRangeId]
  );
  const loader = useMemo(
    () => createTracesLatencyMapLoader({ callApmApi, environment, kuery }),
    [environment, kuery]
  );

  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj="apmTracesLatencyMapPanel">
      <HostLoadedLatencyMap
        source={source}
        loader={loader}
        timeResolutionMs={TIME_RESOLUTION_MS}
        unit="traces"
        selection={selection}
        failedOnly={failedOnly}
        onFailedOnlyChange={onFailedOnlyChange}
        onSelectionCommit={onSelectionChange}
        isUpdating={isUpdating}
        timeZone={timeZone === 'local' ? undefined : timeZone}
      />
    </EuiPanel>
  );
}
