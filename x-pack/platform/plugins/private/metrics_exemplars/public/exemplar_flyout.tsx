/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiLoadingSpinner, EuiText } from '@elastic/eui';
import type { CoreStart } from '@kbn/core/public';
import type { ObservabilityIndexes } from '@kbn/discover-utils';
import { FlyoutTemplate } from '@kbn/flyout-template';
import { i18n } from '@kbn/i18n';
import type { DocViewsRegistry } from '@kbn/unified-doc-viewer';
import {
  FlyoutHistoryKeyContext,
  UnifiedDocViewer,
  UnifiedDocViewerObservabilityTracesOverview,
  useAdhocDataView,
  useSpanFlyoutData,
} from '@kbn/unified-doc-viewer-plugin/public';
import {
  EXEMPLAR_FLYOUT_HISTORY_KEY,
  EXEMPLARS_INDEX_PATTERN,
  METRICS_EXEMPLARS_PLUGIN_ID,
  TABLE_TAB_ID,
  TRACE_OVERVIEW_TAB_ID,
} from './constants';
import { getExemplarRecord, getSpanReference } from './exemplar_utils';
import type { Exemplar, SpanReference } from './types';

const FLYOUT_TITLE = i18n.translate('xpack.metricsExemplars.flyout.title', {
  defaultMessage: 'Exemplar details',
});

interface ExemplarFlyoutProps {
  readonly exemplar: Exemplar;
  readonly indexes: ObservabilityIndexes;
}

const ExemplarTraceOverview = ({
  indexes,
  spanReference: { traceId, spanId },
}: {
  indexes: ObservabilityIndexes;
  spanReference: SpanReference;
}) => {
  // TODO: Look the span up in the chart's time range once Lens passes it to `onPointClick`.
  // Until then it uses the global time filter, which differs for dashboard panels with a
  // custom time range.
  const { hit, loading } = useSpanFlyoutData({ spanId, traceId });
  const index = hit?.raw._index;
  const { dataView, error } = useAdhocDataView({ index: index ?? null });

  if (loading || (index && !dataView && !error)) {
    return <EuiLoadingSpinner />;
  }

  if (!hit || !dataView) {
    return (
      <EuiText size="s" color="subdued">
        {i18n.translate('xpack.metricsExemplars.flyout.noTraceData', {
          defaultMessage: 'No trace data found for this exemplar.',
        })}
      </EuiText>
    );
  }

  return (
    <UnifiedDocViewerObservabilityTracesOverview
      hit={hit}
      dataView={dataView}
      indexes={indexes}
      profileId={METRICS_EXEMPLARS_PLUGIN_ID}
    />
  );
};

/** Adds the trace Overview tab before the default Table and JSON tabs. */
const withTraceOverviewTab =
  (indexes: ObservabilityIndexes, spanReference: SpanReference) => (registry: DocViewsRegistry) => {
    registry.add({
      id: TRACE_OVERVIEW_TAB_ID,
      title: i18n.translate('xpack.metricsExemplars.flyout.overviewTab', {
        defaultMessage: 'Overview',
      }),
      order: 0,
      render: () => <ExemplarTraceOverview indexes={indexes} spanReference={spanReference} />,
    });
    return registry;
  };

const ExemplarDocViewer = ({ exemplar, indexes }: ExemplarFlyoutProps) => {
  const record = useMemo(() => getExemplarRecord(exemplar), [exemplar]);
  const spanReference = useMemo(() => getSpanReference(exemplar), [exemplar]);
  const docViewsRegistry = useMemo(
    () => spanReference && withTraceOverviewTab(indexes, spanReference),
    [indexes, spanReference]
  );
  const { dataView, error } = useAdhocDataView({ index: EXEMPLARS_INDEX_PATTERN });

  if (error) {
    return (
      <EuiText size="s" color="danger">
        {error}
      </EuiText>
    );
  }

  if (!dataView) {
    return <EuiLoadingSpinner />;
  }

  return (
    <FlyoutHistoryKeyContext.Provider value={EXEMPLAR_FLYOUT_HISTORY_KEY}>
      {/* `textBasedHits` makes the JSON tab show the record instead of fetching it by `_index` and `_id`. */}
      <UnifiedDocViewer
        hit={record}
        dataView={dataView}
        textBasedHits={[record]}
        docViewsRegistry={docViewsRegistry}
        initialTabId={spanReference ? TRACE_OVERVIEW_TAB_ID : TABLE_TAB_ID}
      />
    </FlyoutHistoryKeyContext.Provider>
  );
};

/** Opens the exemplar details in a managed core flyout, so it works on every surface rendering the chart. */
export const openExemplarFlyout = (
  core: CoreStart,
  exemplar: Exemplar,
  indexes: ObservabilityIndexes
): void => {
  core.overlays.openFlyoutTemplate(
    {
      session: 'start',
      historyKey: EXEMPLAR_FLYOUT_HISTORY_KEY,
      size: 's',
      'aria-label': FLYOUT_TITLE,
    },
    ({ onClose }) => (
      <FlyoutTemplate onClose={onClose}>
        <FlyoutTemplate.Header title={FLYOUT_TITLE} />
        <FlyoutTemplate.Body>
          <ExemplarDocViewer exemplar={exemplar} indexes={indexes} />
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    )
  );
};
