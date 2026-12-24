/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiInMemoryTable,
  EuiSpacer,
  EuiText,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import { MOBILE_ENDPOINT_ROWS, type MobileEndpoint } from '../../../../common/types/network';
import { DataPanel } from '../../../components/data_panel';
import { TruncatedUrl } from '../../../components/truncated_url';
import { useFormatters } from '../../../hooks/use_formatters';
import { useTraceFlyout } from '../../../hooks/use_trace_flyout';
import { CHECK_APP_PROPAGATION } from '../../../utils/trace_messages';
import {
  badgeColumnPreset,
  contentMetricColumnPreset,
  textActionColumnPreset,
} from '../../../utils/column_presets';
import { formatDurationMs, formatTotalDurationMs } from '../../../utils/format_duration';
import {
  requestTraceActions,
  TRACE_COLUMN_DESCRIPTION,
} from '../../network/components/request_traces';

const TITLE = i18n.translate('xpack.digitalExperience.mobile.network.endpoints.title', {
  defaultMessage: 'Endpoints',
});

const SUBTITLE = i18n.translate('xpack.digitalExperience.mobile.network.endpoints.subtitle', {
  // The server picks the endpoints by their requests, so a sort orders those alone.
  defaultMessage:
    'Shows up to {limit} endpoints with the most requests, by method, host and endpoint. Ids in a path are shown as {id}; time spent is what an endpoint costs the app in total.',
  values: { id: '{id}', limit: MOBILE_ENDPOINT_ROWS },
});

const EMPTY_MESSAGE = i18n.translate('xpack.digitalExperience.mobile.network.endpoints.empty', {
  defaultMessage: 'No HTTP requests in this time range.',
});

const METHOD_LABEL = i18n.translate('xpack.digitalExperience.mobile.network.endpoints.method', {
  defaultMessage: 'Method',
});

const ENDPOINT_LABEL = i18n.translate('xpack.digitalExperience.mobile.network.endpoints.endpoint', {
  defaultMessage: 'Endpoint',
});

const UNKNOWN_ENDPOINT = i18n.translate(
  'xpack.digitalExperience.mobile.network.endpoints.unknownEndpoint',
  { defaultMessage: 'Unknown endpoint' }
);

const REQUESTS_LABEL = i18n.translate('xpack.digitalExperience.mobile.network.endpoints.requests', {
  defaultMessage: 'Requests',
});

const P95_LABEL = i18n.translate('xpack.digitalExperience.mobile.network.endpoints.p95', {
  defaultMessage: 'Duration (p95)',
});

const TIME_SPENT_LABEL = i18n.translate(
  'xpack.digitalExperience.mobile.network.endpoints.timeSpent',
  { defaultMessage: 'Time spent' }
);

const CLIENT_ERRORS_LABEL = i18n.translate(
  'xpack.digitalExperience.mobile.network.endpoints.clientErrors',
  { defaultMessage: '4xx' }
);

const SERVER_ERRORS_LABEL = i18n.translate(
  'xpack.digitalExperience.mobile.network.endpoints.serverErrors',
  { defaultMessage: '5xx' }
);

const NETWORK_FAILURES_LABEL = i18n.translate(
  'xpack.digitalExperience.mobile.network.endpoints.networkFailures',
  { defaultMessage: 'Network failures' }
);

const FAILURE_RATE_LABEL = i18n.translate(
  'xpack.digitalExperience.mobile.network.endpoints.failureRate',
  { defaultMessage: 'Failure rate' }
);

/** Defines a failure, and the cancelled requests the SDKs do not mark yet. */
export const FAILURE_RATE_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.mobile.network.endpoints.failureRateTooltip',
  {
    defaultMessage:
      'A failure is a 4xx or 5xx status, or no status with an error. The rate is failures over the requests with a known outcome. Until the SDKs mark cancelled requests, they count as network failures.',
  }
);

const FAILURE_BREAKDOWN_LABEL = i18n.translate(
  'xpack.digitalExperience.mobile.network.endpoints.failureBreakdown',
  { defaultMessage: 'Failure breakdown' }
);

// The counts are formatted apart from the plural, which reads the raw number of known outcomes.
const failedOfKnownOutcome = (failed: string, withOutcome: number, withOutcomeText: string) =>
  i18n.translate('xpack.digitalExperience.mobile.network.endpoints.failedOfKnownOutcome', {
    defaultMessage:
      '{failed} of {withOutcomeText} {withOutcome, plural, one {request} other {requests}} with a known outcome failed',
    values: { failed, withOutcome, withOutcomeText },
  });

const TRACE_LABEL = i18n.translate('xpack.digitalExperience.mobile.network.endpoints.trace', {
  defaultMessage: 'Trace',
});

/** A class's share of the requests with a known outcome, which its column shows and sorts by. */
const shareOf = (count: number, { withOutcome }: MobileEndpoint): number | null =>
  withOutcome > 0 ? count / withOutcome : null;

// An endpoint without a known outcome has no share: EUI sorts null last in either direction.
const sortByShare =
  (field: 'clientErrors' | 'serverErrors' | 'networkFailures') =>
  (endpoint: MobileEndpoint): number | null =>
    shareOf(endpoint[field], endpoint);

/** An endpoint's host and path, side by side or `stacked`, the host above. */
const EndpointCell = ({
  host,
  endpoint,
  stacked = false,
}: {
  host: string | null;
  endpoint: string | null;
  stacked?: boolean;
}) => (
  <EuiFlexGroup
    direction={stacked ? 'column' : 'row'}
    gutterSize={stacked ? 'none' : 'xs'}
    responsive={false}
    alignItems={stacked ? 'stretch' : 'center'}
    wrap={false}
  >
    {host && (
      <EuiFlexItem grow={false}>
        <EuiText size="xs" color="subdued" data-test-subj="digitalExperienceMobileNetworkHost">
          {host}
        </EuiText>
      </EuiFlexItem>
    )}
    <EuiFlexItem data-test-subj="digitalExperienceMobileNetworkEndpointPath">
      {endpoint === null ? (
        <EuiText
          size="s"
          color="subdued"
          data-test-subj="digitalExperienceMobileNetworkUnknownEndpoint"
        >
          {UNKNOWN_ENDPOINT}
        </EuiText>
      ) : (
        <TruncatedUrl url={endpoint} />
      )}
    </EuiFlexItem>
  </EuiFlexGroup>
);

/**
 * An endpoint's failure rate on a phone's card, with its failures by class folded underneath, as
 * the card has no room for their columns.
 */
const FailureBreakdown = ({
  endpoint: { clientErrors, serverErrors, networkFailures, withOutcome },
  rate,
  formatNumber,
}: {
  endpoint: MobileEndpoint;
  rate: React.ReactNode;
  formatNumber: (value: number) => string;
}) => {
  const accordionId = useGeneratedHtmlId({ prefix: 'failureBreakdown' });
  const failed = clientErrors + serverErrors + networkFailures;
  return (
    // The column keeps its numbers on one line; the breakdown's sentence wraps within the card.
    <div css={{ whiteSpace: 'normal' }}>
      {rate}
      <EuiAccordion
        id={accordionId}
        buttonContent={
          <EuiText component="span" size="xs">
            {FAILURE_BREAKDOWN_LABEL}
          </EuiText>
        }
        paddingSize="s"
        data-test-subj="digitalExperienceMobileNetworkFailureBreakdown"
      >
        <EuiText size="xs" color="subdued">
          {failedOfKnownOutcome(formatNumber(failed), withOutcome, formatNumber(withOutcome))}
        </EuiText>
        <EuiSpacer size="xs" />
        <EuiDescriptionList
          type="column"
          compressed
          listItems={[
            { title: CLIENT_ERRORS_LABEL, description: formatNumber(clientErrors) },
            { title: SERVER_ERRORS_LABEL, description: formatNumber(serverErrors) },
            { title: NETWORK_FAILURES_LABEL, description: formatNumber(networkFailures) },
          ]}
        />
      </EuiAccordion>
    </div>
  );
};

/** The endpoints the application called, with their latency, time spent and failures by class. */
export function EndpointsPanel({
  endpoints,
  isLoading,
}: {
  endpoints: MobileEndpoint[];
  isLoading: boolean;
}) {
  const { formatNumber, formatPercent } = useFormatters();
  const { traceAction, flyout } = useTraceFlyout();
  const prefix = useGeneratedHtmlId({ prefix: 'mobileRequestTrace' });

  const renderShare = (count: number, endpoint: MobileEndpoint) => {
    const share = shareOf(count, endpoint);
    if (share === null) {
      return <EmptyCellValue />;
    }
    return `${formatPercent(share)} (${formatNumber(count)})`;
  };

  const renderFailureRate = (failureRate: number | null) => {
    if (failureRate === null) {
      return <EmptyCellValue />;
    }
    return (
      <EuiText
        size="s"
        color={failureRate > 0 ? 'danger' : 'subdued'}
        data-test-subj="digitalExperienceMobileNetworkFailureRate"
      >
        {formatPercent(failureRate)}
      </EuiText>
    );
  };

  const columns: Array<EuiBasicTableColumn<MobileEndpoint>> = [
    {
      field: 'method',
      name: METHOD_LABEL,
      ...badgeColumnPreset<MobileEndpoint>(),
      render: (method: string) => {
        return <EuiBadge color="hollow">{method}</EuiBadge>;
      },
    },
    {
      // The field makes the endpoint each row's header, as `rowHeader` names it.
      field: 'endpoint',
      name: ENDPOINT_LABEL,
      // Below this the table scrolls, rather than squeezing the endpoint out of view.
      minWidth: '16em',
      render: (endpoint: string | null, { host }: MobileEndpoint) => {
        return <EndpointCell host={host} endpoint={endpoint} />;
      },
      // A card is too narrow for both on one line, where the host would leave the path no width.
      mobileOptions: {
        render: ({ host, endpoint }: MobileEndpoint) => {
          return <EndpointCell host={host} endpoint={endpoint} stacked />;
        },
      },
    },
    {
      field: 'count',
      name: REQUESTS_LABEL,
      sortable: true,
      ...contentMetricColumnPreset<MobileEndpoint>(),
      render: (count: number) => {
        return (
          <span data-test-subj="digitalExperienceMobileNetworkRequests">{formatNumber(count)}</span>
        );
      },
    },
    {
      field: 'p95Ms',
      name: P95_LABEL,
      sortable: true,
      ...contentMetricColumnPreset<MobileEndpoint>(),
      render: (p95Ms: number | null) => {
        return p95Ms === null ? <EmptyCellValue /> : formatDurationMs(p95Ms);
      },
    },
    {
      field: 'timeSpentMs',
      name: TIME_SPENT_LABEL,
      sortable: true,
      ...contentMetricColumnPreset<MobileEndpoint>(),
      // An endpoint without a timed request has no total, rather than a measured zero: EUI sorts it
      // last in either direction.
      render: (timeSpentMs: number | null) => {
        return timeSpentMs === null ? <EmptyCellValue /> : formatTotalDurationMs(timeSpentMs);
      },
    },
    {
      field: 'clientErrors',
      name: CLIENT_ERRORS_LABEL,
      sortable: sortByShare('clientErrors'),
      ...contentMetricColumnPreset<MobileEndpoint>(),
      // A phone's card folds the failure classes under the failure rate.
      mobileOptions: { show: false },
      render: (clientErrors: number, endpoint: MobileEndpoint) => {
        return (
          <span data-test-subj="digitalExperienceMobileNetworkClientErrors">
            {renderShare(clientErrors, endpoint)}
          </span>
        );
      },
    },
    {
      field: 'serverErrors',
      name: SERVER_ERRORS_LABEL,
      sortable: sortByShare('serverErrors'),
      ...contentMetricColumnPreset<MobileEndpoint>(),
      mobileOptions: { show: false },
      render: (serverErrors: number, endpoint: MobileEndpoint) => {
        return (
          <span data-test-subj="digitalExperienceMobileNetworkServerErrors">
            {renderShare(serverErrors, endpoint)}
          </span>
        );
      },
    },
    {
      field: 'networkFailures',
      name: NETWORK_FAILURES_LABEL,
      sortable: sortByShare('networkFailures'),
      ...contentMetricColumnPreset<MobileEndpoint>(),
      mobileOptions: { show: false },
      render: (networkFailures: number, endpoint: MobileEndpoint) => {
        return (
          <span data-test-subj="digitalExperienceMobileNetworkNetworkFailures">
            {renderShare(networkFailures, endpoint)}
          </span>
        );
      },
    },
    {
      field: 'failureRate',
      name: FAILURE_RATE_LABEL,
      // The header's own tooltip, so no interactive icon nests in its sort button.
      description: FAILURE_RATE_TOOLTIP,
      sortable: true,
      ...contentMetricColumnPreset<MobileEndpoint>(),
      render: (failureRate: number | null) => {
        return renderFailureRate(failureRate);
      },
      mobileOptions: {
        render: (endpoint: MobileEndpoint) => {
          // Without a known outcome there are no failures to break down.
          if (endpoint.failureRate === null) {
            return <EmptyCellValue />;
          }
          return (
            <FailureBreakdown
              endpoint={endpoint}
              rate={renderFailureRate(endpoint.failureRate)}
              formatNumber={formatNumber}
            />
          );
        },
      },
    },
    {
      ...textActionColumnPreset<MobileEndpoint>(),
      name: TRACE_LABEL,
      description: TRACE_COLUMN_DESCRIPTION,
      actions: requestTraceActions<MobileEndpoint>({
        hasOwnSpan: true,
        traceAction,
        triggerId: (row) => `${prefix}-${endpoints.indexOf(row)}`,
        // The waterfall's title names the request, as the browser's does by its URL.
        urlOf: ({ host, endpoint }) =>
          host && endpoint ? `https://${host}${endpoint}` : undefined,
        propagationHelp: CHECK_APP_PROPAGATION,
      }),
    },
  ];

  return (
    <DataPanel
      title={TITLE}
      subtitle={SUBTITLE}
      isLoading={isLoading}
      isEmpty={endpoints.length === 0}
      emptyMessage={EMPTY_MESSAGE}
      data-test-subj="digitalExperienceMobileNetworkEndpoints"
    >
      <EuiInMemoryTable<MobileEndpoint>
        tableCaption={TITLE}
        items={endpoints}
        columns={columns}
        rowHeader="endpoint"
        tableLayout="auto"
        scrollableInline
        sorting={{ sort: { field: 'p95Ms', direction: 'desc' } }}
      />
      {flyout}
    </DataPanel>
  );
}
