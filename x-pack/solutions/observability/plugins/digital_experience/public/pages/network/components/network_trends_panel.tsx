/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { NetworkTrendQueryParams } from '../../../../common/network_trend_esql';
import { useEnvironment } from '../../../hooks/use_environment';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { usePersistedChoice } from '../../../hooks/use_persisted_choice';
import { useProjectRouting } from '../../../hooks/use_project_routing';
import { useTimeRange } from '../../../hooks/use_time_range';
import { onLensBrushTimeRange } from '../../../utils/brush_time_range';
import {
  NETWORK_TREND,
  NETWORK_TRENDS,
  networkTrendAttributes,
  networkTrendConfig,
  networkTrendTitle,
} from '../utils/network_trend_lens';
import type { NetworkTrend, NetworkTrendQueries } from '../utils/network_trend_lens';

const TREND_STORAGE_KEY = 'xpack.digitalExperience.network.trend';

const TREND_LEGEND = i18n.translate('xpack.digitalExperience.network.trends.trendLegend', {
  defaultMessage: 'Request trend',
});

const TREND_BUTTON_LABELS: Record<NetworkTrend, string> = {
  [NETWORK_TREND.latency]: i18n.translate('xpack.digitalExperience.network.trends.latencyButton', {
    defaultMessage: 'Latency',
  }),
  [NETWORK_TREND.failureRate]: i18n.translate(
    'xpack.digitalExperience.network.trends.failureRateButton',
    { defaultMessage: 'Failure rate' }
  ),
  [NETWORK_TREND.status]: i18n.translate('xpack.digitalExperience.network.trends.statusButton', {
    defaultMessage: 'Status codes',
  }),
};

// Each describes what the chart counts, including its denominator.
const TREND_DESCRIPTIONS: Record<NetworkTrend, string> = {
  [NETWORK_TREND.latency]: i18n.translate(
    'xpack.digitalExperience.network.trends.latencyDescription',
    {
      defaultMessage:
        'The median, 95th percentile and average duration of the browser’s HTTP requests (fetch and XHR) per interval.',
    }
  ),
  [NETWORK_TREND.failureRate]: i18n.translate(
    'xpack.digitalExperience.network.trends.failureRateDescription',
    {
      defaultMessage:
        'The share of the HTTP requests that failed per interval: an HTTP 4xx or 5xx status, or an error such as no response. Requests with neither a status nor an error are not counted.',
    }
  ),
  [NETWORK_TREND.status]: i18n.translate(
    'xpack.digitalExperience.network.trends.statusDescription',
    {
      defaultMessage:
        'The HTTP requests per interval by the class of their response status, or without a response when the request failed before one arrived.',
    }
  ),
};

const CHART_HEIGHT = 220;

// The descriptions share one grid cell, so it is as tall as the longest and the chart below does not
// move when another trend is picked.
const descriptionsStyle = css({ display: 'grid' });
const descriptionStyle = css({ gridArea: '1 / 1' });
const hiddenDescriptionStyle = css({ gridArea: '1 / 1', visibility: 'hidden' });

const TREND_OPTIONS = NETWORK_TRENDS.map((trend) => ({
  id: trend,
  label: TREND_BUTTON_LABELS[trend],
  'data-test-subj': `digitalExperienceNetworkTrend-${trend}`,
}));

/**
 * The HTTP requests of the application over the time range, as one Lens chart to pick: their
 * latency, the share that failed, or their response statuses. It reads the Network tab's
 * environment and range, and has Lens's actions (Inspect, Open in Discover, Add to dashboard).
 * None where Lens is disabled.
 */
export function NetworkTrendsPanel({
  serviceName,
  filters,
  queries,
  kuery,
  descriptions,
  lastReloadRequestTime,
}: {
  serviceName: string;
  /** The page's filters of the browser's queries; unused with `queries`. */
  filters?: NetworkTrendQueryParams['filters'];
  /** The charts' queries; the browser's when unset. Memoized by the caller, as they key the charts. */
  queries?: NetworkTrendQueries;
  /** A KQL query Lens applies to the charts' documents, e.g. the mobile Network tab's; none when unset. */
  kuery?: string;
  /** Descriptions that replace the browser's, for a source whose requests they don't describe. */
  descriptions?: Partial<Record<NetworkTrend, string>>;
  /**
   * When the tab's Refresh was last clicked: a relative range like `now-24h` stays the same
   * strings, so without it the chart would keep its data while the tables reload.
   */
  lastReloadRequestTime?: number;
}) {
  const { lens } = useKibanaServices();
  // Lens runs its own query, so it is routed to the space's projects as the tables' are.
  const projectRouting = useProjectRouting();
  const { euiTheme } = useEuiTheme();
  const { environment } = useEnvironment();
  const {
    timeRange: { rangeFrom, rangeTo },
    setTimeRange,
  } = useTimeRange();
  const [trend, setTrend] = usePersistedChoice<NetworkTrend>(
    TREND_STORAGE_KEY,
    NETWORK_TRENDS,
    NETWORK_TREND.latency
  );

  const attributes = useMemo(
    () =>
      networkTrendAttributes(
        networkTrendConfig({
          trend,
          params: { serviceName, environment, filters },
          queries,
          colors: {
            p50: euiTheme.colors.vis.euiColorVis0,
            p95: euiTheme.colors.vis.euiColorVis2,
            average: euiTheme.colors.vis.euiColorVis1,
            failureRate: euiTheme.colors.danger,
            success: euiTheme.colors.success,
            redirect: euiTheme.colors.mediumShade,
            clientError: euiTheme.colors.warning,
            serverError: euiTheme.colors.danger,
            noResponse: euiTheme.colors.darkShade,
          },
        })
      ),
    [trend, serviceName, environment, filters, queries, euiTheme]
  );
  const query = useMemo(() => ({ language: 'kuery', query: kuery ?? '' }), [kuery]);
  const timeRange = useMemo(() => ({ from: rangeFrom, to: rangeTo }), [rangeFrom, rangeTo]);
  const onBrushEnd = useMemo(() => onLensBrushTimeRange(setTimeRange), [setTimeRange]);

  if (!lens) {
    return null;
  }
  const { EmbeddableComponent } = lens;

  return (
    <EuiPanel hasBorder data-test-subj="digitalExperienceNetworkTrends">
      <EuiFlexGroup justifyContent="spaceBetween" alignItems="flexStart" gutterSize="m">
        <EuiFlexItem>
          <EuiTitle size="xs">
            <h2>{networkTrendTitle(trend)}</h2>
          </EuiTitle>
          <div css={descriptionsStyle}>
            {NETWORK_TRENDS.map((id) => (
              <EuiText
                key={id}
                size="xs"
                color="subdued"
                css={id === trend ? descriptionStyle : hiddenDescriptionStyle}
              >
                {descriptions?.[id] ?? TREND_DESCRIPTIONS[id]}
              </EuiText>
            ))}
          </div>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonGroup
            legend={TREND_LEGEND}
            options={TREND_OPTIONS}
            idSelected={trend}
            onChange={setTrend}
            buttonSize="compressed"
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      {/* Mounted anew for another trend: the embeddable keeps the title it was mounted with. */}
      <EmbeddableComponent
        key={trend}
        projectRouting={projectRouting}
        id={`digitalExperienceNetworkTrend-${trend}`}
        attributes={attributes}
        timeRange={timeRange}
        lastReloadRequestTime={lastReloadRequestTime}
        query={query}
        onBrushEnd={onBrushEnd}
        viewMode="view"
        withDefaultActions
        noPadding
        style={{ height: CHART_HEIGHT }}
      />
    </EuiPanel>
  );
}
