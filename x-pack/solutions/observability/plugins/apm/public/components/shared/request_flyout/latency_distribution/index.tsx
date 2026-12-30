/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import { css } from '@emotion/react';
import { ProcessorEvent } from '@kbn/apm-types-shared';
import { DurationDistributionChart } from '@kbn/apm-ui-shared';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React from 'react';
import { ChartTitleToolTip } from '../../../app/correlations/chart_title_tool_tip';
import { FETCH_STATUS, isPending } from '../../../../hooks/use_fetcher';
import { TotalDocCountLabel } from '../../charts/duration_distribution_chart/total_doc_count_label';
import { MIN_TAB_TITLE_HEIGHT } from '../../charts/duration_distribution_chart_with_scrubber';
import { useRequestFlyoutLatencyDistribution } from './use_request_flyout_latency_distribution';

/** Latency distribution of the calls of the source service to the connection. */
export function RequestFlyoutLatencyDistribution() {
  const { chartData, hasData, percentileThresholdValue, status, totalDocCount, unavailable } =
    useRequestFlyoutLatencyDistribution();

  // Shared DurationDistributionChart only gates on `loading`. Treat NOT_INITIATED like LOADING
  // so we don't mount elastic-charts with an empty histogram / NaN y-domain on the first render.
  const loading = isPending(status);

  return (
    <section data-test-subj="requestFlyoutSection-latencyDistribution">
      <EuiFlexGroup
        css={css`
          min-height: ${MIN_TAB_TITLE_HEIGHT}px;
        `}
        alignItems="center"
        gutterSize="s"
      >
        <EuiFlexItem grow={false}>
          <EuiTitle size="xs">
            <h3 data-test-subj="requestFlyoutLatencyDistributionTitle">
              {i18n.translate('xpack.apm.requestFlyout.distribution.panelTitle', {
                defaultMessage: 'Latency distribution',
              })}
            </h3>
          </EuiTitle>
        </EuiFlexItem>

        <EuiFlexItem grow={false}>
          <ChartTitleToolTip />
        </EuiFlexItem>

        <EuiFlexItem grow={false}>
          <TotalDocCountLabel eventType={ProcessorEvent.span} totalDocCount={totalDocCount} />
        </EuiFlexItem>
      </EuiFlexGroup>

      <EuiSpacer size="s" />

      {unavailable ? (
        <EuiText size="xs" color="subdued" data-test-subj="requestFlyoutLatencyUnavailable">
          <FormattedMessage
            id="xpack.apm.requestFlyout.distribution.unavailableDescription"
            defaultMessage="Latency distribution is unavailable because the caller list is too long."
          />
        </EuiText>
      ) : (
        <DurationDistributionChart
          data={hasData ? chartData : []}
          markerValue={percentileThresholdValue ?? 0}
          hasData={hasData}
          loading={loading}
          hasError={status === FETCH_STATUS.FAILURE}
          eventType={ProcessorEvent.span}
          data-test-subj="requestFlyoutLatencyDistributionChart"
        />
      )}
    </section>
  );
}
