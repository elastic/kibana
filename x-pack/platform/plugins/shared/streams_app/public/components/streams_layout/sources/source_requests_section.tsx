/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBasicTable,
  EuiFlexGroup,
  EuiHorizontalRule,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { useTimeRangeUpdate } from '../../../hooks/use_time_range_update';
import {
  formatEventsRate,
  formatPercentage,
  formatPercentageParts,
  formatRateParts,
} from '../../../services/unit_stats_client/format_stats';
import type {
  FailureRateView,
  SourceFailureStatusView,
  SourceRequestsView,
} from '../../../services/unit_stats_client/types';
import { StatCell } from '../../stream_detail_overview/stat_cell';
import { useSourceRequests } from '../../unit_stats/use_source_requests';
import { FlyoutPanel } from '../destinations/flyout_panel';
import {
  getOtherFailureStatuses,
  getSourceFailureClasses,
  getSourceFailureRangeSubtitle,
  hasSourceFailures,
} from './source_failures';
import { SourceRequestsChart } from './source_requests_chart';

function EmptyStateMessage({
  dataTestSubj,
  children,
}: React.PropsWithChildren<{ dataTestSubj: string }>) {
  return (
    <EuiText size="s" color="subdued" data-test-subj={dataTestSubj}>
      <p>{children}</p>
    </EuiText>
  );
}

/** A percentage and a rate side by side, as the flyout shows them. */
function FailureFigures({
  failure,
  dataTestSubj,
}: {
  failure: FailureRateView;
  dataTestSubj: string;
}) {
  const percentage = formatPercentageParts(failure.percentage);
  const rate = formatRateParts(failure.rate);

  return (
    <EuiFlexGroup responsive wrap={false} gutterSize="m">
      <StatCell
        data-test-subj={`${dataTestSubj}Percentage`}
        title={i18n.translate('xpack.streams.sources.requests.percentageLabel', {
          defaultMessage: 'Percentage',
        })}
        value={percentage.value}
        unit={percentage.unit === '' ? undefined : percentage.unit}
      />
      <StatCell
        data-test-subj={`${dataTestSubj}Rate`}
        title={i18n.translate('xpack.streams.sources.requests.rateLabel', {
          defaultMessage: 'Rate',
        })}
        value={rate.value}
        unit={rate.unit === '' ? undefined : rate.unit}
      />
    </EuiFlexGroup>
  );
}

const OTHER_STATUS_COLUMNS: Array<EuiBasicTableColumn<SourceFailureStatusView>> = [
  {
    field: 'statusCode',
    name: i18n.translate('xpack.streams.sources.requests.statusCodeColumn', {
      defaultMessage: 'Status code',
    }),
  },
  {
    field: 'percentage',
    name: i18n.translate('xpack.streams.sources.requests.percentageColumn', {
      defaultMessage: 'Percentage',
    }),
    render: (percentage: number | null) => formatPercentage(percentage),
  },
  {
    field: 'rate',
    name: i18n.translate('xpack.streams.sources.requests.rateColumn', {
      defaultMessage: 'Rate',
    }),
    render: (rate: number | null) => formatEventsRate(rate),
  },
];

/** The requests, the failed share, each class with failures and the other statuses. */
function RequestFailures({
  requests,
  chart,
}: {
  requests: SourceRequestsView;
  chart: React.ReactNode;
}) {
  const { failed } = requests;
  const rate = formatRateParts(requests.rate);
  const otherStatuses = getOtherFailureStatuses(failed);

  return (
    <>
      <EuiFlexGroup responsive wrap gutterSize="m">
        <StatCell
          data-test-subj="streamsSourceRequestsRate"
          title={i18n.translate('xpack.streams.sources.requests.requestsLabel', {
            defaultMessage: 'Requests',
          })}
          value={rate.value}
          unit={rate.unit === '' ? undefined : rate.unit}
        />
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiTitle size="xxs">
        <h4>
          {i18n.translate('xpack.streams.sources.requests.failedTitle', {
            defaultMessage: 'Failed',
          })}
        </h4>
      </EuiTitle>
      <FailureFigures failure={failed.total} dataTestSubj="streamsSourceRequestsFailed" />
      {getSourceFailureClasses(failed).map(({ key, title, cause, failure }) => (
        <React.Fragment key={key}>
          <EuiHorizontalRule margin="m" />
          <div data-test-subj={`streamsSourceRequests${key}`}>
            <EuiTitle size="xxs">
              <h4>{title}</h4>
            </EuiTitle>
            <EuiSpacer size="s" />
            <FailureFigures failure={failure} dataTestSubj={`streamsSourceRequests${key}`} />
            <EuiText size="xs" color="subdued" data-test-subj={`streamsSourceRequests${key}Cause`}>
              {cause}
            </EuiText>
          </div>
        </React.Fragment>
      ))}
      {otherStatuses.length > 0 && (
        <>
          <EuiHorizontalRule margin="m" />
          <EuiBasicTable
            data-test-subj="streamsSourceRequestsOtherStatuses"
            tableCaption={i18n.translate('xpack.streams.sources.requests.otherStatusesCaption', {
              defaultMessage: 'Other failed requests by status code',
            })}
            items={otherStatuses}
            columns={OTHER_STATUS_COLUMNS}
          />
        </>
      )}
      {chart && (
        <>
          <EuiSpacer size="m" />
          {chart}
        </>
      )}
    </>
  );
}

/**
 * What the panel shows under its warning, from the most specific to the least: failed requests,
 * then a part that could not load, then no requests, and last requests that all were accepted.
 */
function RequestsOutcome({
  requests,
  hasPartialError,
  chart,
}: {
  requests: SourceRequestsView;
  hasPartialError: boolean;
  chart: React.ReactNode;
}) {
  if (hasSourceFailures(requests.failed))
    return <RequestFailures requests={requests} chart={chart} />;

  // Part of the stats could not load, so it is not known whether anything failed. The series is
  // its own query, and shows what it has.
  if (hasPartialError) return <>{chart}</>;

  if (requests.rate === null) {
    return (
      <EmptyStateMessage dataTestSubj="streamsSourceRequestsNoData">
        {i18n.translate('xpack.streams.sources.requests.noData', {
          defaultMessage: 'No requests in this time range.',
        })}
      </EmptyStateMessage>
    );
  }

  return (
    <>
      {chart}
      {chart && <EuiSpacer size="m" />}
      <EmptyStateMessage dataTestSubj="streamsSourceRequestsNone">
        {i18n.translate('xpack.streams.sources.requests.noFailures', {
          defaultMessage: 'No failed requests in this time range.',
        })}
      </EmptyStateMessage>
    </>
  );
}

/**
 * The requests of a source, for its flyout, over the range of the page's time picker, with its own
 * picker. It is always there, so that the picker is always within reach. It says when it could not
 * load, and a part that could not load is a warning above what did.
 */
export function SourceRequestsSection({ sourceId }: { sourceId: string }) {
  const { value, loading, error } = useSourceRequests(sourceId);
  const { updateTimeRange } = useTimeRangeUpdate();

  return (
    <SourceRequestsPanel
      value={value}
      loading={loading}
      error={error}
      showTimePicker
      onBrushEnd={updateTimeRange}
    />
  );
}

export function SourceRequestsPanel({
  value,
  loading,
  error,
  showTimePicker,
  onBrushEnd,
}: {
  value: ReturnType<typeof useSourceRequests>['value'];
  loading: boolean;
  error?: Error;
  showTimePicker: boolean;
  onBrushEnd?: (range: { from: string; to: string }) => void;
}) {
  const requests = value?.stats.requests;
  const loadError = error?.message ?? (value?.status === 'error' ? value.error?.reason : undefined);
  const partialError = value?.status === 'ready' ? value.error?.reason : undefined;

  const renderBody = () => {
    if (loading && !value) {
      return (
        <EuiFlexGroup justifyContent="center" data-test-subj="streamsSourceRequestsLoading">
          <EuiLoadingSpinner size="l" />
        </EuiFlexGroup>
      );
    }

    if (loadError !== undefined || !requests) {
      return (
        <KbnDangerCallout
          announceOnMount
          size="s"
          data-test-subj="streamsSourceRequestsError"
          title={i18n.translate('xpack.streams.sources.requests.errorTitle', {
            defaultMessage: 'Could not load requests',
          })}
          text={loadError}
        />
      );
    }

    const chart =
      requests.series && requests.series.points.length > 0 ? (
        <SourceRequestsChart series={requests.series} onBrushEnd={onBrushEnd} />
      ) : null;

    return (
      <>
        {partialError !== undefined && (
          <>
            <KbnWarningCallout
              announceOnMount
              size="s"
              data-test-subj="streamsSourceRequestsPartialError"
              title={i18n.translate('xpack.streams.sources.requests.partialErrorTitle', {
                defaultMessage: 'Some stats could not be loaded',
              })}
              text={partialError}
            />
            <EuiSpacer size="m" />
          </>
        )}
        <RequestsOutcome
          requests={requests}
          hasPartialError={partialError !== undefined}
          chart={chart}
        />
      </>
    );
  };

  return (
    <FlyoutPanel
      data-test-subj="streamsSourceRequestsSection"
      title={i18n.translate('xpack.streams.sources.requests.title', {
        defaultMessage: 'Requests',
      })}
      subtitle={
        requests && !loadError && hasSourceFailures(requests.failed)
          ? getSourceFailureRangeSubtitle()
          : i18n.translate('xpack.streams.sources.requests.subtitle', {
              defaultMessage: 'For the selected time range',
            })
      }
      showTimePicker={showTimePicker}
    >
      {renderBody()}
    </FlyoutPanel>
  );
}
