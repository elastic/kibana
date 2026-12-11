/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EuiDelayRender, EuiEmptyPrompt, EuiSkeletonText } from '@elastic/eui';
import type { ObservabilityIndexes } from '@kbn/discover-utils/src';
import { i18n } from '@kbn/i18n';
import React from 'react';
import {
  FlyoutHistoryKeyContext,
  useFlyoutHistoryKey,
} from '../../../doc_viewer_flyout/flyout_history_key_context';
import { useAdhocDataView } from '../components/full_screen_waterfall/hooks/use_adhoc_data_view';
import {
  useSpanFlyoutData,
  type UseSpanFlyoutDataParams,
} from '../components/full_screen_waterfall/waterfall_flyout/span_flyout/use_span_flyout_data';
import { Overview } from './overview';

export interface OverviewWithFetchingProps {
  /** A span is looked up by its trace id and span id together. */
  traceId: string;
  spanId: string;
  indexes: ObservabilityIndexes;
  profileId: string;
  /** Window the span is looked up in. Defaults to the global time filter. */
  timeRange?: UseSpanFlyoutDataParams['timeRange'];
  /** EUI flyout `historyKey` of the flyout rendering this, so nested flyouts get a Back button to it. */
  flyoutHistoryKey?: symbol;
}

/**
 * The traces overview of one span, fetching the span document and its data view itself.
 * For callers that only know the span's ids, such as a metric exemplar.
 */
export const OverviewWithFetching = ({
  traceId,
  spanId,
  indexes,
  profileId,
  timeRange,
  flyoutHistoryKey,
}: OverviewWithFetchingProps) => {
  const parentFlyoutHistoryKey = useFlyoutHistoryKey();
  const { hit, loading } = useSpanFlyoutData({ spanId, traceId, timeRange });
  const index = hit?.raw._index;
  const { dataView, error } = useAdhocDataView({ index: index ?? null });

  if (loading || (index && !dataView && !error)) {
    return (
      <EuiDelayRender delay={300}>
        <EuiSkeletonText />
      </EuiDelayRender>
    );
  }

  if (!hit || !dataView) {
    return (
      <EuiEmptyPrompt
        data-test-subj="unifiedDocViewerTracesOverviewNoTraceData"
        iconType="magnify"
        titleSize="s"
        title={
          <h2>
            {i18n.translate(
              'unifiedDocViewer.observability.traces.overviewWithFetching.noTraceData.title',
              { defaultMessage: 'No trace data found' }
            )}
          </h2>
        }
        body={
          <p>
            {i18n.translate(
              'unifiedDocViewer.observability.traces.overviewWithFetching.noTraceData.body',
              { defaultMessage: 'The trace may no longer be available.' }
            )}
          </p>
        }
      />
    );
  }

  return (
    <FlyoutHistoryKeyContext.Provider value={flyoutHistoryKey ?? parentFlyoutHistoryKey}>
      <Overview hit={hit} dataView={dataView} indexes={indexes} profileId={profileId} />
    </FlyoutHistoryKeyContext.Provider>
  );
};
