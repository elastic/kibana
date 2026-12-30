/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import React, { useMemo } from 'react';
import { dynamic } from '@kbn/shared-ux-utility';
import { useApmParams } from '../../../hooks/use_apm_params';
import { TraceList } from './trace_list';
import { useFallbackToTransactionsFetcher } from '../../../hooks/use_fallback_to_transactions_fetcher';
import { AggregatedTransactionsBadge } from '../../shared/aggregated_transactions_badge';
import { useTimeRange } from '../../../hooks/use_time_range';
import { useProgressiveFetcher } from '../../../hooks/use_progressive_fetcher';
import { FETCH_STATUS } from '../../../hooks/use_fetcher';
import { useTracesLatencyMapEnabled } from '../../../hooks/use_traces_latency_map_enabled';
import { getTraceSelectionParams, isFailedOnly } from './latency_map/latency_map_query';
import { useLatencyMapState } from './latency_map/use_latency_map_state';

// Loaded with the map only: the page does not carry the chart while the map is off.
const TracesLatencyMap = dynamic(() =>
  import('./latency_map/traces_latency_map').then((mod) => ({ default: mod.TracesLatencyMap }))
);

export function TopTracesOverview() {
  const {
    query: { environment, kuery, rangeFrom, rangeTo },
  } = useApmParams('/traces');
  const { start, end } = useTimeRange({ rangeFrom, rangeTo });

  const { fallbackToTransactions } = useFallbackToTransactionsFetcher({
    kuery,
  });

  const isLatencyMapEnabled = useTracesLatencyMapEnabled();
  const { selection, failedOnly, setSelection, setFailedOnly } = useLatencyMapState({
    enabled: isLatencyMapEnabled,
    start,
    end,
  });
  // Empty while the map is off or selects nothing: the request is then the one it always was.
  const selectionParams = useMemo(
    () => getTraceSelectionParams({ selection, failedOnly }),
    [selection, failedOnly]
  );

  const response = useProgressiveFetcher(
    (callApmApi) => {
      if (start && end) {
        return callApmApi('GET /internal/apm/traces', {
          params: {
            query: {
              environment,
              kuery,
              start,
              end,
              ...selectionParams,
            },
          },
        });
      }
    },
    [environment, kuery, start, end, selectionParams]
  );

  return (
    <EuiFlexGroup direction="column">
      {fallbackToTransactions && (
        <EuiFlexItem grow={false}>
          <AggregatedTransactionsBadge />
        </EuiFlexItem>
      )}

      {isLatencyMapEnabled && (
        <EuiFlexItem grow={false} style={{ minWidth: 0 }}>
          <TracesLatencyMap
            environment={environment}
            kuery={kuery}
            start={start}
            end={end}
            selection={selection}
            failedOnly={failedOnly}
            onSelectionChange={setSelection}
            onFailedOnlyChange={setFailedOnly}
            isUpdating={response.status === FETCH_STATUS.LOADING}
          />
        </EuiFlexItem>
      )}

      <EuiFlexItem grow style={{ minWidth: 0 }}>
        <TraceList
          response={response}
          selection={selection}
          failedOnly={isFailedOnly({ selection, failedOnly })}
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}
