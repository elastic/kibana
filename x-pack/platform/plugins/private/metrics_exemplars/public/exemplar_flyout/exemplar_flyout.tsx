/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import useAsync from 'react-use/lib/useAsync';
import { EuiLoadingSpinner, EuiText } from '@elastic/eui';
import type { CoreStart } from '@kbn/core/public';
import type { DataViewsPublicPluginStart } from '@kbn/data-views-plugin/public';
import type { ObservabilityIndexes } from '@kbn/discover-utils';
import { FlyoutTemplate } from '@kbn/flyout-template';
import { i18n } from '@kbn/i18n';
import type { DocViewsRegistry } from '@kbn/unified-doc-viewer';
import {
  UnifiedDocViewer,
  UnifiedDocViewerObservabilityTracesOverviewWithFetching,
} from '@kbn/unified-doc-viewer-plugin/public';
import {
  EXEMPLAR_FLYOUT_HISTORY_KEY,
  EXEMPLARS_INDEX_PATTERN,
  METRICS_EXEMPLARS_PLUGIN_ID,
  TABLE_TAB_ID,
  TIMESTAMP_COLUMN,
  TRACE_OVERVIEW_TAB_ID,
} from '../constants';
import { getExemplarRecord, getSpanReference } from './exemplar_utils';
import type { Exemplar, SpanReference } from '../types';

const FLYOUT_TITLE = i18n.translate('xpack.metricsExemplars.flyout.title', {
  defaultMessage: 'Exemplar details',
});

interface ExemplarFlyoutProps {
  readonly exemplar: Exemplar;
  readonly indexes: ObservabilityIndexes;
  readonly dataViews: DataViewsPublicPluginStart;
}

/** Ad hoc data view over the exemplar data streams, so the Table tab shows the mapped field types. */
const useAdHocExemplarsDataView = (dataViews: DataViewsPublicPluginStart) =>
  useAsync(
    () =>
      dataViews.create(
        // The id is stable, so the service caches the view across flyout openings.
        {
          id: 'metrics-exemplars-ad-hoc',
          title: EXEMPLARS_INDEX_PATTERN,
          timeFieldName: TIMESTAMP_COLUMN,
        },
        undefined,
        false
      ),
    [dataViews]
  );

/** Adds the trace Overview tab before the default Table and JSON tabs. */
const withTraceOverviewTab =
  (indexes: ObservabilityIndexes, { traceId, spanId }: SpanReference) =>
  (registry: DocViewsRegistry) => {
    registry.add({
      id: TRACE_OVERVIEW_TAB_ID,
      title: i18n.translate('xpack.metricsExemplars.flyout.traceOverviewTab', {
        defaultMessage: 'Trace overview',
      }),
      order: 0,
      render: () => (
        <UnifiedDocViewerObservabilityTracesOverviewWithFetching
          traceId={traceId}
          spanId={spanId}
          indexes={indexes}
          profileId={METRICS_EXEMPLARS_PLUGIN_ID}
          flyoutHistoryKey={EXEMPLAR_FLYOUT_HISTORY_KEY}
        />
      ),
    });
    return registry;
  };

const ExemplarDocViewer = ({ exemplar, indexes, dataViews }: ExemplarFlyoutProps) => {
  const record = useMemo(() => getExemplarRecord(exemplar), [exemplar]);
  const spanReference = useMemo(() => getSpanReference(exemplar), [exemplar]);
  const docViewsRegistry = useMemo(
    () => spanReference && withTraceOverviewTab(indexes, spanReference),
    [indexes, spanReference]
  );
  const { value: dataView, error } = useAdHocExemplarsDataView(dataViews);

  if (error) {
    return (
      <EuiText size="s" color="danger">
        {i18n.translate('xpack.metricsExemplars.flyout.dataViewError', {
          defaultMessage: 'The exemplar fields could not be loaded.',
        })}
      </EuiText>
    );
  }

  if (!dataView) {
    return <EuiLoadingSpinner />;
  }

  return (
    // `textBasedHits` makes the JSON tab show the record instead of fetching it by `_index` and `_id`.
    <UnifiedDocViewer
      hit={record}
      dataView={dataView}
      textBasedHits={[record]}
      docViewsRegistry={docViewsRegistry}
      initialTabId={spanReference ? TRACE_OVERVIEW_TAB_ID : TABLE_TAB_ID}
    />
  );
};

/** Opens the exemplar details in a managed core flyout, so it works on every surface rendering the chart. */
export const openExemplarFlyout = (
  core: CoreStart,
  exemplar: Exemplar,
  indexes: ObservabilityIndexes,
  dataViews: DataViewsPublicPluginStart
): void => {
  core.overlays.openFlyoutTemplate(
    {
      session: 'start',
      historyKey: EXEMPLAR_FLYOUT_HISTORY_KEY,
      size: 'm',
      'aria-label': FLYOUT_TITLE,
    },
    ({ onClose }) => (
      <FlyoutTemplate onClose={onClose}>
        <FlyoutTemplate.Header title={FLYOUT_TITLE} />
        <FlyoutTemplate.Body>
          <ExemplarDocViewer exemplar={exemplar} indexes={indexes} dataViews={dataViews} />
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    )
  );
};
