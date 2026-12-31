/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonGroup, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import type { EuiButtonGroupOptionProps } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { OBSERVABILITY_TRACES_LATENCY_MAP_ENABLED_FEATURE_FLAG_KEY } from '../../../../common/apm_feature_flags';
import {
  EdgePayloadMetricsList,
  hasEdgePayloadMetrics,
} from '../../app/service_map/popover/edge_payload_metrics';
import { getEnvironmentLabel } from '../../../../common/environment_filter_values';
import { LatencyAggregationType } from '../../../../common/latency_aggregation_types';
import { asAbsoluteDateTime } from '../../../../common/utils/formatters';
import { RequestFlyoutFailedCalls } from './failed_calls';
import { RequestFlyoutLatencyDistribution } from './latency_distribution';
import { RequestFlyoutLatencyMap, useRequestFlyoutMapSelection } from './latency_map';
import { RequestFlyoutOperations } from './operations';
import { RequestFlyoutRedMetrics } from './red_metrics';
import { useRequestFlyoutContext } from './request_flyout_context';
import { RequestFlyoutResources } from './resources';
import { RequestFlyoutTransactions } from './transactions';

const LATENCY_MAP_VIEW = 'latencyMap';
const METRICS_VIEW = 'metrics';

type MetricsView = typeof LATENCY_MAP_VIEW | typeof METRICS_VIEW;

const METRICS_VIEW_OPTIONS: Array<EuiButtonGroupOptionProps & { id: MetricsView }> = [
  {
    id: LATENCY_MAP_VIEW,
    label: i18n.translate('xpack.apm.latencyMap.latencyMapViewButtonLabel', {
      defaultMessage: 'Latency map',
    }),
    iconType: 'chartHeatmap',
    'data-test-subj': 'latencyMapLatencyMapToggle',
  },
  {
    id: METRICS_VIEW,
    label: i18n.translate('xpack.apm.latencyMap.keyMetricsViewButtonLabel', {
      defaultMessage: 'Key metrics',
    }),
    iconType: 'chartLine',
    'data-test-subj': 'latencyMapKeyMetricsToggle',
  },
];

/**
 * Body shared by the flyout of an edge and the flyout of one resource of a grouped edge: the key
 * metrics, then the operations or transactions and the failed calls, or the resources of a grouped
 * edge. Rendered inside the child provider of its flyout level.
 */
export function RequestFlyoutBody() {
  const { connection, filters, deps } = useRequestFlyoutContext();
  const mapSelection = useRequestFlyoutMapSelection();
  const { environment, start, end } = filters;
  const latencyMapEnabled = deps.core.featureFlags.useBooleanValue(
    OBSERVABILITY_TRACES_LATENCY_MAP_ENABLED_FEATURE_FLAG_KEY,
    false
  );

  const [latencyAggregationType, setLatencyAggregationType] = useState(LatencyAggregationType.avg);
  const [view, setView] = useState<MetricsView>(LATENCY_MAP_VIEW);

  const hasResources = connection.dependencies.length > 0;
  const isGroupedEdge = !!connection.groupedResources?.length;
  const isServiceToService = !!connection.targetServiceName;
  // A grouped edge lists resources from destination metrics, which have no span duration, so a
  // selection cannot narrow that table. The map stays off until it can.
  const showLatencyMap =
    latencyMapEnabled && hasResources && !isGroupedEdge && view === LATENCY_MAP_VIEW;

  return (
    <>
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

      {latencyMapEnabled && hasResources && !isGroupedEdge ? (
        <EuiButtonGroup
          legend={i18n.translate('xpack.apm.latencyMap.metricsViewGroupAriaLabel', {
            defaultMessage: 'Key metrics or latency map',
          })}
          buttonSize="compressed"
          isFullWidth
          idSelected={view}
          options={METRICS_VIEW_OPTIONS}
          onChange={(id) => {
            const next = id === LATENCY_MAP_VIEW ? LATENCY_MAP_VIEW : METRICS_VIEW;
            setView(next);
            if (next === METRICS_VIEW) {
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
      ) : // Without resources there are no metrics to fetch: show the ones that came with the map.
      hasEdgePayloadMetrics(connection.payloadMetrics) ? (
        <EdgePayloadMetricsList metrics={connection.payloadMetrics} />
      ) : (
        <EuiText size="s" color="subdued" data-test-subj="requestFlyoutMetricsNotAvailable">
          {i18n.translate('xpack.apm.requestFlyout.metricsNotAvailable', {
            defaultMessage:
              'Metrics are not available for this connection: the resources it calls are unknown.',
          })}
        </EuiText>
      )}

      <EuiSpacer size="m" />

      {isGroupedEdge ? (
        // The operations and failed calls of a grouped edge live in the flyout of each resource.
        <RequestFlyoutResources />
      ) : (
        <>
          <EuiTitle size="xs">
            <h3
              data-test-subj={
                isServiceToService
                  ? 'requestFlyoutTransactionsTitle'
                  : 'requestFlyoutOperationsTitle'
              }
            >
              {isServiceToService
                ? i18n.translate('xpack.apm.requestFlyout.transactionsTitle', {
                    defaultMessage: 'Transactions',
                  })
                : i18n.translate('xpack.apm.requestFlyout.operationsTitle', {
                    defaultMessage: 'Operations',
                  })}
            </h3>
          </EuiTitle>
          <EuiText size="xs" color="subdued">
            {isServiceToService
              ? i18n.translate('xpack.apm.requestFlyout.transactionsCaption', {
                  defaultMessage: '{source} transactions that call {target}',
                  values: { source: connection.sourceLabel, target: connection.targetLabel },
                })
              : i18n.translate('xpack.apm.requestFlyout.operationsCaption', {
                  defaultMessage: 'What {source} calls on {target}',
                  values: { source: connection.sourceLabel, target: connection.targetLabel },
                })}
          </EuiText>
          <EuiSpacer size="s" />

          {isServiceToService ? <RequestFlyoutTransactions /> : <RequestFlyoutOperations />}

          <EuiSpacer size="l" />

          <RequestFlyoutFailedCalls />
        </>
      )}
    </>
  );
}
