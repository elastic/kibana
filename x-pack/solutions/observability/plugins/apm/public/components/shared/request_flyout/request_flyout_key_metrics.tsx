/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonGroup, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import type { EuiButtonGroupOptionProps } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { memo, useState } from 'react';
import { OBSERVABILITY_TRACES_LATENCY_MAP_ENABLED_FEATURE_FLAG_KEY } from '../../../../common/apm_feature_flags';
import {
  EdgePayloadMetricsList,
  hasEdgePayloadMetrics,
} from '../../app/service_map/popover/edge_payload_metrics';
import { getEnvironmentLabel } from '../../../../common/environment_filter_values';
import { LatencyAggregationType } from '../../../../common/latency_aggregation_types';
import { asAbsoluteDateTime } from '../../../../common/utils/formatters';
import { RequestFlyoutLatencyDistribution } from './latency_distribution';
import { RequestFlyoutLatencyMap, useRequestFlyoutMapSelection } from './latency_map';
import { RequestFlyoutRedMetrics } from './red_metrics';
import { useRequestFlyoutContext } from './request_flyout_context';

type MetricsView = 'latencyMap' | 'metrics';

const METRICS_VIEW_OPTIONS: Array<EuiButtonGroupOptionProps & { id: MetricsView }> = [
  {
    id: 'latencyMap',
    label: i18n.translate('xpack.apm.latencyMap.latencyMapViewButtonLabel', {
      defaultMessage: 'Latency map',
    }),
    iconType: 'chartHeatmap',
    'data-test-subj': 'latencyMapLatencyMapToggle',
  },
  {
    id: 'metrics',
    label: i18n.translate('xpack.apm.latencyMap.keyMetricsViewButtonLabel', {
      defaultMessage: 'Key metrics',
    }),
    iconType: 'chartLine',
    'data-test-subj': 'latencyMapKeyMetricsToggle',
  },
];

interface RequestFlyoutKeyMetricsProps {
  /**
   * Replaces these charts with the latency map when the flag is on. Off for a grouped resource
   * edge, whose table a selection cannot narrow.
   */
  allowLatencyMap?: boolean;
}

/**
 * Key metrics of an edge flyout: the map's time range and environment, then the latency,
 * throughput and failed-rate charts. A group edge uses this same block for the calls behind it.
 */
export const RequestFlyoutKeyMetrics = memo(
  ({ allowLatencyMap = false }: RequestFlyoutKeyMetricsProps) => {
    const { connection, filters, deps } = useRequestFlyoutContext();
    const mapSelection = useRequestFlyoutMapSelection();
    const { environment, start, end } = filters;
    const [latencyAggregationType, setLatencyAggregationType] = useState(
      LatencyAggregationType.avg
    );
    const [view, setView] = useState<MetricsView>('latencyMap');
    const hasResources = connection.dependencies.length > 0;
    const latencyMapFlag = deps.core.featureFlags.useBooleanValue(
      OBSERVABILITY_TRACES_LATENCY_MAP_ENABLED_FEATURE_FLAG_KEY,
      false
    );
    const latencyMapEnabled = allowLatencyMap && hasResources && latencyMapFlag;
    // A group flyout can hand a selection to this one while it shows the metrics. Only the map shows
    // and clears a selection, so go back to it.
    if (view === 'metrics' && (mapSelection?.selection || mapSelection?.failedOnly)) {
      setView('latencyMap');
    }
    const showLatencyMap = latencyMapEnabled && view === 'latencyMap';

    return (
      <section data-test-subj="requestFlyoutKeyMetrics">
        <EuiText size="s" color="subdued">
          {i18n.translate('xpack.apm.requestFlyout.inheritedFilters', {
            defaultMessage:
              '{rangeFrom} – {rangeTo} · Environment: {environment} · inherited from the map',
            values: {
              rangeFrom: asAbsoluteDateTime(new Date(start).getTime()),
              rangeTo: asAbsoluteDateTime(new Date(end).getTime()),
              environment: getEnvironmentLabel(environment),
            },
          })}
        </EuiText>

        <EuiSpacer size="m" />

        {latencyMapEnabled ? (
          <EuiButtonGroup
            legend={i18n.translate('xpack.apm.latencyMap.metricsViewGroupAriaLabel', {
              defaultMessage: 'Key metrics or latency map',
            })}
            buttonSize="compressed"
            isFullWidth
            idSelected={view}
            options={METRICS_VIEW_OPTIONS}
            onChange={(id) => {
              const next = id === 'latencyMap' ? 'latencyMap' : 'metrics';
              setView(next);
              if (next === 'metrics') {
                mapSelection?.clear();
              }
            }}
            data-test-subj="latencyMapMetricsViewToggle"
          />
        ) : (
          <EuiTitle size="xs">
            <h3>
              {i18n.translate('xpack.apm.requestFlyout.keyMetricsSectionTitle', {
                defaultMessage: 'Key metrics',
              })}
            </h3>
          </EuiTitle>
        )}
        <EuiSpacer size="s" />
        {showLatencyMap ? (
          <RequestFlyoutLatencyMap />
        ) : hasResources ? (
          <>
            <RequestFlyoutRedMetrics
              latencyAggregationType={latencyAggregationType}
              setLatencyAggregationType={setLatencyAggregationType}
            />
            <EuiSpacer size="m" />
            <RequestFlyoutLatencyDistribution />
          </>
        ) : hasEdgePayloadMetrics(connection.payloadMetrics) ? (
          <EdgePayloadMetricsList metrics={connection.payloadMetrics} />
        ) : (
          <EuiText size="s" color="subdued" data-test-subj="requestFlyoutMetricsNotAvailable">
            {i18n.translate('xpack.apm.requestFlyout.metricsNotAvailable', {
              defaultMessage:
                'Metrics are not available for this connection: the resources it calls are unknown.',
            })}
          </EuiText>
        )}
      </section>
    );
  }
);
