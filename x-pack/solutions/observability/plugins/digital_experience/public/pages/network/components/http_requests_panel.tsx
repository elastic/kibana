/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  useGeneratedHtmlId,
  EuiHorizontalRule,
  EuiSpacer,
  EuiTitle,
  EuiProgress,
  EuiFlexGroup,
  EuiFlexItem,
  EuiBadge,
  EuiInMemoryTable,
  EuiText,
} from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import type { HttpRequestGroup } from '../../../../common/types/network';
import { useTraceFlyout } from '../../../hooks/use_trace_flyout';
import { useFormatters } from '../../../hooks/use_formatters';
import { formatDurationMs } from '../../../utils/format_duration';
import {
  badgeColumnPreset,
  metricColumnPreset,
  textActionColumnPreset,
} from '../../../utils/column_presets';
import { TraceHelp } from '../../../components/trace_help';
import { DataPanel } from '../../../components/data_panel';
import { TruncatedUrl } from '../../../components/truncated_url';
import { requestTraceActions, TRACE_COLUMN_DESCRIPTION } from './request_traces';

const TITLE = i18n.translate('xpack.digitalExperience.network.httpRequests.title', {
  defaultMessage: 'HTTP requests',
});

const SUBTITLE = i18n.translate('xpack.digitalExperience.network.httpRequests.subtitle', {
  defaultMessage:
    'Most frequent fetch and XHR requests. Failures include HTTP errors and requests without a response. Select View trace to investigate a slow or failed request.',
});

const METHOD_LABEL = i18n.translate('xpack.digitalExperience.network.httpRequests.method', {
  defaultMessage: 'Method',
});

const URL_LABEL = i18n.translate('xpack.digitalExperience.network.httpRequests.url', {
  defaultMessage: 'URL',
});

const REQUESTS_LABEL = i18n.translate('xpack.digitalExperience.network.httpRequests.requests', {
  defaultMessage: 'Requests',
});

const P95_LABEL = i18n.translate('xpack.digitalExperience.network.httpRequests.p95', {
  defaultMessage: 'Duration (p95)',
});

const EMPTY_MESSAGE = i18n.translate('xpack.digitalExperience.network.httpRequests.empty', {
  defaultMessage: 'No fetch or XHR requests in this time range.',
});

const FAILED_LABEL = i18n.translate('xpack.digitalExperience.network.httpRequests.failed', {
  defaultMessage: 'Failed',
});

const TRACE_LABEL = i18n.translate('xpack.digitalExperience.network.httpRequests.trace', {
  defaultMessage: 'Trace',
});

/** The requests the browser made the most, by method and URL, with their duration and failures. */
export function HttpRequestsPanel({
  requests,
  isLoading,
}: {
  requests: HttpRequestGroup[];
  isLoading: boolean;
}) {
  const { traceAction, flyout } = useTraceFlyout();
  const prefix = useGeneratedHtmlId({ prefix: 'requestTrace' });
  const { formatNumber, formatPercent } = useFormatters();

  const columns: Array<EuiBasicTableColumn<HttpRequestGroup>> = [
    {
      field: 'method',
      name: METHOD_LABEL,
      ...badgeColumnPreset<HttpRequestGroup>(),
      render: (method: string) => {
        return <EuiBadge color="hollow">{method}</EuiBadge>;
      },
    },
    {
      field: 'url',
      name: URL_LABEL,
      render: (url: string) => {
        return <TruncatedUrl url={url} />;
      },
    },
    {
      field: 'count',
      name: REQUESTS_LABEL,
      sortable: true,
      ...metricColumnPreset<HttpRequestGroup>(),
      render: (count: number) => {
        return formatNumber(count);
      },
    },
    {
      field: 'p95Ms',
      name: P95_LABEL,
      sortable: true,
      ...metricColumnPreset<HttpRequestGroup>(),
      render: (p95Ms: number | null) => {
        return p95Ms === null ? <EmptyCellValue /> : formatDurationMs(p95Ms);
      },
    },
    {
      field: 'failedRatio',
      name: FAILED_LABEL,
      sortable: true,
      ...metricColumnPreset<HttpRequestGroup>(),
      render: (failedRatio: number | null, { failedCount }) => {
        if (failedRatio === null) {
          return <EmptyCellValue />;
        }
        return (
          <EuiText
            size="s"
            color={failedCount > 0 ? 'danger' : 'subdued'}
            data-test-subj="digitalExperienceNetworkHttpFailed"
          >
            {`${formatPercent(failedRatio)} (${formatNumber(failedCount)})`}
          </EuiText>
        );
      },
    },
    {
      ...textActionColumnPreset<HttpRequestGroup>(),
      name: TRACE_LABEL,
      description: TRACE_COLUMN_DESCRIPTION,
      actions: requestTraceActions<HttpRequestGroup>({
        traceAction,
        triggerId: (row) => `${prefix}-${requests.indexOf(row)}`,
      }),
    },
  ];

  return (
    <DataPanel
      title={TITLE}
      subtitle={SUBTITLE}
      isLoading={isLoading}
      isEmpty={requests.length === 0}
      emptyMessage={EMPTY_MESSAGE}
      showInstrumentationDocs
      data-test-subj="digitalExperienceNetworkHttpRequests"
    >
      <EuiInMemoryTable<HttpRequestGroup>
        tableCaption={TITLE}
        items={requests}
        columns={columns}
        rowHeader="url"
        scrollableInline
        sorting={{ sort: { field: 'count', direction: 'desc' } }}
      />
      <HostCoverage requests={requests} />
      {flyout}
    </DataPanel>
  );
}

function HostCoverage({ requests }: { requests: HttpRequestGroup[] }) {
  const { formatPercent } = useFormatters();
  const hosts = new Map<string, Map<string, number | null>>();
  for (const { url, slowestRequest, slowestFailedRequest } of requests) {
    if (!URL.canParse(url)) continue;
    const { host } = new URL(url);
    if (!host) continue;
    const traces = hosts.get(host) ?? new Map<string, number | null>();
    for (const sample of [slowestRequest, slowestFailedRequest]) {
      if (sample)
        traces.set(JSON.stringify([sample.cluster, sample.traceId]), sample.backendSpanCount);
    }
    if (traces.size) hosts.set(host, traces);
  }
  if (!hosts.size) return null;

  const rows = Array.from(hosts, ([host, traces]) => {
    const counts = Array.from(traces.values()).filter((count) => count !== null);
    const reached = counts.filter((count) => count > 0).length;
    return {
      host,
      reached,
      checked: counts.length,
      unchecked: traces.size - counts.length,
      coverage: counts.length ? reached / counts.length : null,
    };
  });
  const title = i18n.translate('xpack.digitalExperience.network.sampleCoverageTitle', {
    defaultMessage: 'Backend coverage by host',
  });
  const columns: Array<EuiBasicTableColumn<(typeof rows)[number]>> = [
    {
      field: 'host',
      name: i18n.translate('xpack.digitalExperience.network.host', {
        defaultMessage: 'Request host',
      }),
      sortable: true,
      render: (host: string) => <span css={{ overflowWrap: 'anywhere' }}>{host}</span>,
    },
    {
      field: 'coverage',
      name: i18n.translate('xpack.digitalExperience.network.coverage', {
        defaultMessage: 'Backend coverage',
      }),
      sortable: true,
      render: (coverage: number | null) =>
        coverage === null ? (
          <EuiText size="s" color="subdued">
            {i18n.translate('xpack.digitalExperience.network.unavailable', {
              defaultMessage: 'Unavailable',
            })}
          </EuiText>
        ) : (
          <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
            <EuiFlexItem>
              <div aria-hidden="true">
                <EuiProgress size="s" color="primary" value={coverage} max={1} />
              </div>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>{formatPercent(coverage)}</EuiFlexItem>
          </EuiFlexGroup>
        ),
    },
    {
      field: 'reached',
      name: i18n.translate('xpack.digitalExperience.network.reached', {
        defaultMessage: 'With backend spans',
      }),
      sortable: true,
      dataType: 'number',
    },
    {
      field: 'checked',
      name: i18n.translate('xpack.digitalExperience.network.checked', {
        defaultMessage: 'Checked',
      }),
      sortable: true,
      dataType: 'number',
    },
    {
      field: 'unchecked',
      name: i18n.translate('xpack.digitalExperience.network.unchecked', {
        defaultMessage: 'Unchecked',
      }),
      sortable: true,
      dataType: 'number',
    },
  ];
  return (
    <section data-test-subj="digitalExperienceHostCoverage" aria-label={title}>
      <EuiHorizontalRule margin="m" />
      <EuiTitle size="xxs">
        <h3>{title}</h3>
      </EuiTitle>
      <EuiSpacer size="xs" />
      <EuiText size="s" color="subdued">
        {i18n.translate('xpack.digitalExperience.network.sampleCoverageHelp', {
          defaultMessage:
            'Share of checked traces with backend spans. Each host counts unique traces from the slowest and slowest failed requests above. Unchecked traces are excluded.',
        })}
      </EuiText>
      <EuiSpacer size="s" />
      <EuiInMemoryTable
        pagination={false}
        tableCaption={title}
        items={rows}
        columns={columns}
        compressed
        rowHeader="host"
        scrollableInline
        sorting={{ sort: { field: 'host', direction: 'asc' } }}
      />
      {rows.some((row) => row.unchecked > 0) && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="s" color="subdued">
            {i18n.translate('xpack.digitalExperience.network.uncheckedHelp', {
              defaultMessage:
                'Some traces could not be checked. Retry the search or check your access to backend trace data.',
            })}
          </EuiText>
        </>
      )}
      {rows.some((row) => row.reached < row.checked) && (
        <>
          <EuiSpacer size="s" />
          <TraceHelp />
        </>
      )}
    </section>
  );
}
