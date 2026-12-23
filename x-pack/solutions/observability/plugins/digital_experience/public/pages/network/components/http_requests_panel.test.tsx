/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { apmSharedMock } from '@kbn/apm-shared/public/mocks';
import type { HostTraceCoverage, HttpRequestGroup } from '../../../../common/types/network';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { useTraceDiscoverHref, useTraceHref } from '../../../hooks/use_trace_href';
import { createUiSettingsMock } from '../../../test_utils/ui_settings_mock';
import { HttpRequestsPanel } from './http_requests_panel';

jest.mock('../../../hooks/use_kibana_services');
jest.mock('../../../hooks/use_trace_href', () => ({
  ...jest.requireActual('../../../hooks/use_trace_href'),
  useTraceHref: jest.fn(),
  useTraceDiscoverHref: jest.fn(),
}));

const SLOWEST = {
  traceId: 'a'.repeat(32),
  startTime: '2021-01-18T12:30:00.000Z',
  durationMs: 900,
  backendSpanCount: 3,
  openableInApm: true,
  traceIndices: null,
};
const SLOWEST_FAILED = {
  traceId: 'b'.repeat(32),
  startTime: '2021-01-18T12:31:00.000Z',
  durationMs: 400,
  backendSpanCount: 1,
  openableInApm: true,
  traceIndices: null,
};

const REQUESTS: HttpRequestGroup[] = [
  {
    method: 'GET',
    url: 'https://api.example.com/products',
    count: 400,
    p95Ms: 250,
    failedCount: 50,
    failedRatio: 0.125,
    slowestRequest: SLOWEST,
    slowestFailedRequest: SLOWEST_FAILED,
  },
  {
    method: 'POST',
    url: 'https://api.example.com/cart',
    count: 3,
    p95Ms: null,
    failedCount: 0,
    failedRatio: null,
    slowestRequest: null,
    slowestFailedRequest: null,
  },
];

const toTraceHref = jest.fn((traceId: string | null) =>
  traceId ? `/app/apm/link-to/trace/${traceId}` : undefined
);

const toDiscoverHref = jest.fn((traceId: string | null) =>
  traceId ? `/app/discover#/?trace=${traceId}` : undefined
);

/** Renders the panel with every row's View trace menu open, so its items can be found. */
const renderPanel = (
  requests = REQUESTS,
  isLoading = false,
  coverage: HostTraceCoverage[] = []
) => {
  const result = render(
    <HttpRequestsPanel coverage={coverage} requests={requests} isLoading={isLoading} />,
    {
      wrapper: EuiProvider,
    }
  );
  screen.queryAllByTestId('digitalExperienceNetworkTraceMenuButton').forEach((button) => {
    fireEvent.click(button);
  });
  return result;
};

const services = { uiSettings: createUiSettingsMock() } as unknown as ReturnType<
  typeof useKibanaServices
>;
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useTraceHref).mockReturnValue(toTraceHref);
  jest.mocked(useTraceDiscoverHref).mockReturnValue(toDiscoverHref);
  jest.mocked(useKibanaServices).mockReturnValue(services);
});

describe('HttpRequestsPanel', () => {
  it('opens the selected trace in the shared waterfall', () => {
    jest
      .mocked(useKibanaServices)
      .mockReturnValue({ ...services, apmShared: apmSharedMock.createStartContract() });
    renderPanel();
    fireEvent.click(screen.getByTestId('digitalExperienceNetworkFailedTraceLink'));
    expect(screen.getByRole('heading', { name: 'GET /products' })).toBeVisible();
    expect(screen.getByTestId('trace-waterfall-with-fetching')).toHaveTextContent(
      SLOWEST_FAILED.traceId
    );
  });
  it('shows the checked share separately from failed checks', () => {
    renderPanel(REQUESTS, false, [
      { host: 'api.example.com', checked: 1, reached: 1, unchecked: 1 },
    ]);
    const coverage = within(screen.getByTestId('digitalExperienceHostCoverage'));
    expect(coverage.getByText('api.example.com')).toBeVisible();
    expect(coverage.getByText('100%')).toBeVisible();
    expect(
      within(coverage.getByRole('row', { name: /api.example.com/ })).getAllByRole('cell', {
        name: '1',
      })
    ).toHaveLength(3);
  });

  it('distinguishes unchecked traces from checked traces without backend spans', () => {
    renderPanel(REQUESTS, false, [
      { host: 'api.example.com', checked: 0, reached: 0, unchecked: 1 },
      { host: 'other.example.com', checked: 1, reached: 0, unchecked: 0 },
    ]);
    const coverage = within(screen.getByTestId('digitalExperienceHostCoverage'));
    expect(coverage.getByRole('row', { name: /api.example.com/ })).toHaveTextContent('Unavailable');
    expect(coverage.getByRole('row', { name: /other.example.com/ })).toHaveTextContent('0%');
  });

  it('shows a row per method and URL with its count, p95 and failures', () => {
    renderPanel();

    expect(screen.getByRole('heading', { level: 2, name: 'HTTP requests' })).toBeInTheDocument();
    expect(screen.getByText('GET')).toBeInTheDocument();
    expect(screen.getByText('https://api.example.com/products')).toBeInTheDocument();
    expect(screen.getByText('400')).toBeInTheDocument();
    expect(screen.getByText('250 ms')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceNetworkHttpFailed')).toHaveTextContent(
      '12.5% (50)'
    );
    expect(screen.getByText('POST')).toBeInTheDocument();
  });

  it('links the slowest and the slowest failed request of a group to their traces', () => {
    renderPanel();

    expect(screen.getByTestId('digitalExperienceNetworkSlowestTraceLink')).toHaveAttribute(
      'target',
      '_blank'
    );
    expect(screen.getByTestId('digitalExperienceNetworkFailedTraceLink')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('slowest failed request')
    );
    expect(screen.getByTestId('digitalExperienceNetworkSlowestTraceLink')).toHaveAttribute(
      'href',
      `/app/apm/link-to/trace/${SLOWEST.traceId}`
    );
    expect(screen.getByTestId('digitalExperienceNetworkFailedTraceLink')).toHaveAttribute(
      'href',
      `/app/apm/link-to/trace/${SLOWEST_FAILED.traceId}`
    );
    // The link is to the request's time, for APM to look for its trace around it.
    expect(toTraceHref).toHaveBeenCalledWith(SLOWEST.traceId, SLOWEST);
    expect(toTraceHref).toHaveBeenCalledWith(SLOWEST_FAILED.traceId, SLOWEST_FAILED);
  });

  it('links only the slowest request of a group where none failed', () => {
    renderPanel([{ ...REQUESTS[0], failedCount: 0, failedRatio: 0, slowestFailedRequest: null }]);

    expect(screen.getByTestId('digitalExperienceNetworkSlowestTraceLink')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceNetworkFailedTraceLink')).not.toBeInTheDocument();
  });

  it('says how many backend spans a linked trace has', () => {
    renderPanel();

    expect(screen.getByTestId('digitalExperienceNetworkSlowestTraceLink')).toHaveAttribute(
      'aria-label',
      'View the trace of the slowest request, with 3 backend spans'
    );
    expect(screen.getByTestId('digitalExperienceNetworkFailedTraceLink')).toHaveAttribute(
      'aria-label',
      'View the trace of the slowest failed request, with 1 backend span'
    );
  });

  it('does not link a trace that no backend service wrote a span for, and says why', async () => {
    renderPanel([
      {
        ...REQUESTS[0],
        slowestRequest: { ...SLOWEST, backendSpanCount: 0 },
        slowestFailedRequest: { ...SLOWEST_FAILED, backendSpanCount: 0 },
      },
    ]);

    expect(
      screen.queryByTestId('digitalExperienceNetworkSlowestTraceLink')
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceNetworkFailedTraceLink')).not.toBeInTheDocument();
    // EUI's test icon renders its aria-label as text.
    expect(screen.getByTestId('digitalExperienceNetworkSlowestNoBackend')).toHaveTextContent(
      'No backend spans in the trace of the slowest request'
    );
    expect(screen.getByTestId('digitalExperienceNetworkFailedNoBackend')).toHaveTextContent(
      'No backend spans in the trace of the slowest failed request'
    );
    // The most common cause stays with the reasons: the API never got the trace context.
    expect(screen.getByTestId('digitalExperienceNetworkSlowestNoBackend')).toHaveTextContent(
      'Check that the API receives traceparent'
    );
  });

  it('links the trace with a backend and not the one without, in one row', () => {
    renderPanel([
      {
        ...REQUESTS[0],
        slowestFailedRequest: { ...SLOWEST_FAILED, backendSpanCount: 0, openableInApm: false },
      },
    ]);

    expect(screen.getByTestId('digitalExperienceNetworkSlowestTraceLink')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceNetworkFailedTraceLink')).not.toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceNetworkFailedNoBackend')).toBeInTheDocument();
  });

  it('still links a trace whose backend spans could not be counted, with no claim about them', () => {
    renderPanel([
      {
        ...REQUESTS[0],
        slowestRequest: { ...SLOWEST, backendSpanCount: null },
        slowestFailedRequest: null,
      },
    ]);

    const link = screen.getByTestId('digitalExperienceNetworkSlowestTraceLink');
    expect(link).toHaveAttribute('aria-label', 'View the trace of the slowest request');
    expect(
      screen.queryByTestId('digitalExperienceNetworkSlowestNoBackend')
    ).not.toBeInTheDocument();
  });

  it('has no trace link for a group without a request that has a trace', () => {
    renderPanel([REQUESTS[1]]);

    expect(
      screen.queryByTestId('digitalExperienceNetworkSlowestTraceLink')
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceNetworkFailedTraceLink')).not.toBeInTheDocument();
  });

  it('links the spans of a trace APM cannot open in Discover, not APM, for the request that has them', () => {
    renderPanel([
      {
        ...REQUESTS[0],
        slowestRequest: { ...SLOWEST, openableInApm: false, traceIndices: 'custom-spans-*' },
        slowestFailedRequest: SLOWEST_FAILED,
      },
    ]);

    const link = screen.getByTestId('digitalExperienceNetworkSlowestDiscoverLink');
    expect(link).toHaveAttribute('href', `/app/discover#/?trace=${SLOWEST.traceId}`);
    expect(link).toHaveAttribute(
      'aria-label',
      expect.stringContaining('in Discover, with 3 backend spans')
    );
    expect(link).toHaveAttribute(
      'aria-label',
      expect.stringContaining('APM cannot open this trace')
    );
    expect(
      screen.queryByTestId('digitalExperienceNetworkSlowestTraceLink')
    ).not.toBeInTheDocument();
    // The other request is in APM, as before
    expect(screen.getByTestId('digitalExperienceNetworkFailedTraceLink')).toBeInTheDocument();
    expect(toDiscoverHref).toHaveBeenCalledWith(
      SLOWEST.traceId,
      expect.objectContaining({
        startTime: SLOWEST.startTime,
        durationMs: SLOWEST.durationMs,
        traceIndices: 'custom-spans-*',
      })
    );
  });

  it('shows nothing for a trace APM cannot open where the user cannot open Discover', () => {
    jest.mocked(useTraceDiscoverHref).mockReturnValue(() => undefined);

    renderPanel([{ ...REQUESTS[0], slowestRequest: { ...SLOWEST, openableInApm: false } }]);

    expect(
      screen.queryByTestId('digitalExperienceNetworkSlowestDiscoverLink')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceNetworkSlowestTraceLink')
    ).not.toBeInTheDocument();
  });

  it("links a remote cluster's trace whose spans could not be counted in Discover there, not APM", () => {
    renderPanel([
      {
        ...REQUESTS[0],
        slowestRequest: {
          ...SLOWEST,
          backendSpanCount: null,
          openableInApm: null,
          cluster: 'eu-west',
        },
        slowestFailedRequest: null,
      },
    ]);

    const link = screen.getByTestId('digitalExperienceNetworkSlowestDiscoverLink');
    expect(link).toHaveAttribute('aria-label', 'View the trace of the slowest request');
    expect(
      screen.queryByTestId('digitalExperienceNetworkSlowestTraceLink')
    ).not.toBeInTheDocument();
    expect(toDiscoverHref).toHaveBeenCalledWith(
      SLOWEST.traceId,
      expect.objectContaining({ cluster: 'eu-west' })
    );
  });

  it("says a remote cluster's trace is in Discover for its cluster, not for a transaction", () => {
    renderPanel([
      {
        ...REQUESTS[0],
        // As the server answers for any remote trace, whatever its transactions.
        slowestRequest: { ...SLOWEST, openableInApm: false, cluster: 'eu-west' },
        slowestFailedRequest: null,
      },
    ]);

    expect(screen.getByTestId('digitalExperienceNetworkSlowestDiscoverLink')).toHaveAttribute(
      'aria-label',
      "View the spans of the slowest request in Discover, with 3 backend spans. It was read from a remote cluster, and APM reads this cluster's traces only."
    );
  });

  it('keeps the browser marker, not a Discover link, for a trace without backend spans', () => {
    renderPanel([{ ...REQUESTS[0], slowestRequest: { ...SLOWEST, backendSpanCount: 0 } }]);

    expect(screen.getByTestId('digitalExperienceNetworkSlowestNoBackend')).toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceNetworkSlowestDiscoverLink')
    ).not.toBeInTheDocument();
  });

  it('links a trace to APM when it is not known whether APM can open it', () => {
    renderPanel([{ ...REQUESTS[0], slowestRequest: { ...SLOWEST, openableInApm: null } }]);

    expect(screen.getByTestId('digitalExperienceNetworkSlowestTraceLink')).toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceNetworkSlowestDiscoverLink')
    ).not.toBeInTheDocument();
  });

  it('shows no marker for a trace without backend spans where the user cannot open APM', () => {
    jest.mocked(useTraceHref).mockReturnValue(() => undefined);

    renderPanel([
      {
        ...REQUESTS[0],
        slowestRequest: { ...SLOWEST, backendSpanCount: 0, openableInApm: false },
        slowestFailedRequest: { ...SLOWEST_FAILED, backendSpanCount: 0, openableInApm: false },
      },
    ]);

    expect(
      screen.queryByTestId('digitalExperienceNetworkSlowestNoBackend')
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceNetworkFailedNoBackend')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceNetworkSlowestDiscoverLink')
    ).not.toBeInTheDocument();
  });

  it('has no trace link where the user cannot open APM', () => {
    jest.mocked(useTraceHref).mockReturnValue(() => undefined);

    renderPanel();

    expect(
      screen.queryByTestId('digitalExperienceNetworkSlowestTraceLink')
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceNetworkFailedTraceLink')).not.toBeInTheDocument();
  });

  it('shows a spinner while loading', () => {
    renderPanel(REQUESTS, true);

    expect(screen.getByTestId('digitalExperienceNetworkHttpRequestsLoading')).toBeInTheDocument();
  });

  it('shows the empty state without requests', () => {
    renderPanel([]);

    expect(screen.getByTestId('digitalExperienceNetworkHttpRequestsEmpty')).toBeInTheDocument();
  });
});
