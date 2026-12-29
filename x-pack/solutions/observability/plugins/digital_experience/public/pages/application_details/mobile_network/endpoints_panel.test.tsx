/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EuiProvider } from '@elastic/eui';
import { apmSharedMock } from '@kbn/apm-shared/public/mocks';
import type { MobileEndpoint } from '../../../../common/types/network';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { useTraceDiscoverHref, useTraceHref } from '../../../hooks/use_trace_href';
import { createUiSettingsMock } from '../../../test_utils/ui_settings_mock';
import { EndpointsPanel, FAILURE_RATE_TOOLTIP } from './endpoints_panel';

jest.mock('../../../hooks/use_kibana_services');
// The time range of a trace is the real one: the flyout reads it.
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

const BASE: MobileEndpoint = {
  method: 'GET',
  host: 'api.example.com',
  endpoint: '/products',
  count: 10,
  withOutcome: 10,
  p95Ms: 250,
  avgMs: 100,
  timeSpentMs: 1000,
  clientErrors: 0,
  serverErrors: 0,
  networkFailures: 0,
  failureRate: 0,
  slowestRequest: null,
  slowestFailedRequest: null,
};

// E6: one 404, one 503 and one SocketTimeoutException in 10 requests.
const FAILING: MobileEndpoint = {
  ...BASE,
  clientErrors: 1,
  serverErrors: 1,
  networkFailures: 1,
  failureRate: 0.3,
  slowestRequest: SLOWEST,
};

// E7: A costs more in total, B is slower per request.
const ENDPOINT_A: MobileEndpoint = {
  ...BASE,
  endpoint: '/a',
  count: 1000,
  withOutcome: 1000,
  p95Ms: 150,
  timeSpentMs: 100000,
};
const ENDPOINT_B: MobileEndpoint = {
  ...BASE,
  endpoint: '/b',
  count: 10,
  withOutcome: 10,
  p95Ms: 2500,
  timeSpentMs: 20000,
};

/** Renders the panel with every row's View trace menu open, so its items can be found. */
const renderPanel = (endpoints: MobileEndpoint[], isLoading = false) => {
  const result = render(<EndpointsPanel endpoints={endpoints} isLoading={isLoading} />, {
    wrapper: EuiProvider,
  });
  screen.queryAllByTestId('digitalExperienceNetworkTraceMenuButton').forEach((button) => {
    fireEvent.click(button);
  });
  return result;
};

const endpointOrder = () => {
  return screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getByText(/^\/[abc]$/).textContent);
};

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(useTraceHref)
    .mockReturnValue((traceId: string | null) =>
      traceId ? `/app/apm/link-to/trace/${traceId}` : undefined
    );
  jest
    .mocked(useTraceDiscoverHref)
    .mockReturnValue((traceId: string | null) =>
      traceId ? `/app/discover#/?trace=${traceId}` : undefined
    );
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('EndpointsPanel', () => {
  it('shows the method, the host and the path of an endpoint', () => {
    renderPanel([BASE]);

    expect(screen.getByText('GET')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceMobileNetworkHost')).toHaveTextContent(
      'api.example.com'
    );
    expect(screen.getByText('/products')).toBeInTheDocument();
  });

  it('shows each failure class and the failure rate as a share of the known outcomes', () => {
    renderPanel([FAILING]);

    expect(screen.getByTestId('digitalExperienceMobileNetworkClientErrors')).toHaveTextContent(
      '10%'
    );
    expect(screen.getByTestId('digitalExperienceMobileNetworkServerErrors')).toHaveTextContent(
      '10%'
    );
    expect(screen.getByTestId('digitalExperienceMobileNetworkNetworkFailures')).toHaveTextContent(
      '10%'
    );
    expect(screen.getByTestId('digitalExperienceMobileNetworkFailureRate')).toHaveTextContent(
      '30%'
    );
  });

  it('shows no class shares for an endpoint without a known outcome', () => {
    renderPanel([{ ...BASE, withOutcome: 0, failureRate: null }]);

    expect(screen.queryByTestId('digitalExperienceMobileNetworkFailureRate')).toBeNull();
    expect(screen.getByTestId('digitalExperienceMobileNetworkClientErrors')).not.toHaveTextContent(
      '%'
    );
  });

  it('orders by p95 by default and by time spent on a click of its header', async () => {
    renderPanel([ENDPOINT_A, ENDPOINT_B]);

    expect(endpointOrder()).toEqual(['/b', '/a']);

    await userEvent.click(screen.getByRole('button', { name: /Time spent/ }));
    // Ascending first, so B (20 s) is before A (100 s); a second click puts A first.
    expect(endpointOrder()).toEqual(['/b', '/a']);
    await userEvent.click(screen.getByRole('button', { name: /Time spent/ }));
    expect(endpointOrder()).toEqual(['/a', '/b']);
  });

  it('names an endpoint whose requests record no URL, apart from the "/" endpoint', () => {
    renderPanel([
      { ...BASE, endpoint: null },
      { ...BASE, endpoint: '/' },
    ]);

    expect(screen.getByTestId('digitalExperienceMobileNetworkUnknownEndpoint')).toHaveTextContent(
      'Unknown endpoint'
    );
    expect(screen.getByText('/')).toBeInTheDocument();
  });

  it('sorts a failure class by the share it shows, not by its count', async () => {
    // 10 of 1000 is 1%, 5 of 10 is 50%: by count A would come first.
    renderPanel([
      { ...ENDPOINT_A, clientErrors: 10 },
      { ...ENDPOINT_B, clientErrors: 5 },
    ]);

    const header = () =>
      screen
        .getAllByTestId('tableHeaderSortButton')
        .find((button) => button.textContent === '4xx') as HTMLElement;
    await userEvent.click(header());
    expect(endpointOrder()).toEqual(['/a', '/b']);
    await userEvent.click(header());
    expect(endpointOrder()).toEqual(['/b', '/a']);
  });

  it('shows no time spent without a timed request, apart from a measured zero, and sorts it last', async () => {
    renderPanel([
      { ...ENDPOINT_A, endpoint: '/c', p95Ms: null, avgMs: null, timeSpentMs: null },
      { ...ENDPOINT_B, endpoint: '/a', timeSpentMs: 0 },
      ENDPOINT_B,
    ]);

    const timeSpentOf = (endpoint: string) =>
      within(screen.getByText(endpoint).closest('tr') as HTMLElement)
        .getAllByRole('cell')
        .map((cell) => cell.textContent);
    expect(timeSpentOf('/a')).toContainEqual(expect.stringContaining('0 ms'));
    expect(timeSpentOf('/c')).not.toContainEqual(expect.stringMatching(/\d+ (ms|s|min|h)$/));

    const header = () => screen.getByRole('button', { name: /Time spent/ });
    await userEvent.click(header());
    expect(endpointOrder()).toEqual(['/a', '/b', '/c']);
    await userEvent.click(header());
    expect(endpointOrder()).toEqual(['/b', '/a', '/c']);
  });

  it('puts an endpoint without a known outcome last in either direction of a class', async () => {
    renderPanel([
      { ...ENDPOINT_A, withOutcome: 0 },
      { ...ENDPOINT_B, clientErrors: 5 },
    ]);

    const header = () =>
      screen
        .getAllByTestId('tableHeaderSortButton')
        .find((button) => button.textContent === '4xx') as HTMLElement;
    await userEvent.click(header());
    expect(endpointOrder()).toEqual(['/b', '/a']);
    await userEvent.click(header());
    expect(endpointOrder()).toEqual(['/b', '/a']);
  });

  it('makes the endpoint each row header, a named and an unknown one alike', () => {
    renderPanel([
      { ...BASE, endpoint: '/a' },
      { ...BASE, endpoint: null, host: null },
    ]);

    const headers = screen.getAllByRole('rowheader');
    expect(headers).toHaveLength(2);
    expect(within(headers[0]).getByText('/a')).toBeInTheDocument();
    expect(
      within(headers[1]).getByTestId('digitalExperienceMobileNetworkUnknownEndpoint')
    ).toBeInTheDocument();
  });

  it('shows a trace cell for an endpoint with a sample and none without', () => {
    renderPanel([FAILING, { ...BASE, endpoint: '/other' }]);

    expect(screen.getAllByTestId('digitalExperienceNetworkSlowestTraceLink')).toHaveLength(1);
    expect(screen.getByTestId('digitalExperienceNetworkSlowestTraceLink')).toHaveAttribute(
      'href',
      `/app/apm/link-to/trace/${SLOWEST.traceId}`
    );
    expect(screen.getByTestId('digitalExperienceNetworkSlowestTraceLink')).toHaveAttribute(
      'target',
      '_blank'
    );
  });

  it("opens the request's own span in Discover when its trace has no backend spans", () => {
    renderPanel([
      {
        ...FAILING,
        slowestRequest: { ...SLOWEST, backendSpanCount: 0, openableInApm: false },
      },
    ]);

    const link = screen.getByTestId('digitalExperienceNetworkSlowestDiscoverLink');
    expect(link).toHaveAttribute('href', `/app/discover#/?trace=${SLOWEST.traceId}`);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute(
      'aria-label',
      "View the slowest request's span in Discover; no backend spans in its trace"
    );
    expect(
      screen.queryByTestId('digitalExperienceNetworkSlowestNoBackend')
    ).not.toBeInTheDocument();
  });

  describe('the trace of a request', () => {
    const withFlyout = () =>
      jest.mocked(useKibanaServices).mockReturnValue({
        uiSettings: createUiSettingsMock(),
        apmShared: apmSharedMock.createStartContract(),
      } as unknown as ReturnType<typeof useKibanaServices>);

    it('opens in a flyout titled by the endpoint, without leaving the tab', () => {
      withFlyout();
      renderPanel([FAILING]);

      fireEvent.click(screen.getByTestId('digitalExperienceNetworkSlowestTraceLink'));

      const flyout = screen.getByTestId('digitalExperienceTraceFlyout');
      expect(within(flyout).getByRole('heading', { name: 'GET /products' })).toBeInTheDocument();
      expect(flyout).toHaveTextContent('3 backend spans');
    });

    it('titles the flyout with the endpoint as it reads, not as a URL escapes its id', () => {
      withFlyout();
      renderPanel([{ ...FAILING, endpoint: '/orders/{id}/items' }]);

      fireEvent.click(screen.getByTestId('digitalExperienceNetworkSlowestTraceLink'));

      expect(
        within(screen.getByTestId('digitalExperienceTraceFlyout')).getByRole('heading', {
          name: 'GET /orders/{id}/items',
        })
      ).toBeInTheDocument();
    });

    it('names the trace context of the app, not the browser CORS, when no backend span is there', () => {
      // Without Discover to read the app's own span in, the item says why there is nothing to open.
      jest.mocked(useTraceDiscoverHref).mockReturnValue(() => undefined);
      renderPanel([
        {
          ...FAILING,
          slowestRequest: { ...SLOWEST, backendSpanCount: 0, openableInApm: false },
        },
      ]);

      const item = screen.getByTestId('digitalExperienceNetworkSlowestNoBackend');
      expect(item).toHaveTextContent('Check that the app sends the trace context to this host');
      expect(item).not.toHaveTextContent('CORS');
      expect(item).not.toHaveTextContent('traceparent');
    });
  });

  it('names each sample in the View trace menu, when both open in Discover', () => {
    const ownSpan = { ...SLOWEST, backendSpanCount: 0, openableInApm: false };
    renderPanel([
      {
        ...FAILING,
        slowestRequest: ownSpan,
        slowestFailedRequest: { ...ownSpan, traceId: 'b'.repeat(32) },
      },
    ]);

    // One menu per row, whose items say which request they open, not a color or a hover.
    expect(screen.getAllByTestId('digitalExperienceNetworkTraceMenuButton')).toHaveLength(1);
    expect(screen.getByTestId('digitalExperienceNetworkSlowestDiscoverLink')).toHaveTextContent(
      /^Slowest request\(/
    );
    expect(screen.getByTestId('digitalExperienceNetworkFailedDiscoverLink')).toHaveTextContent(
      /^Slowest failed request\(/
    );
  });

  it('says the table lists the endpoints with the most requests, whatever its sort', () => {
    renderPanel([BASE]);

    expect(screen.getByText(/Shows up to 50 endpoints with the most requests/)).toBeInTheDocument();
  });

  it('explains the failure rate in a tooltip, including the cancelled requests', async () => {
    renderPanel([BASE]);

    await userEvent.hover(screen.getByRole('button', { name: /Failure rate/ }));

    expect(await screen.findByText(FAILURE_RATE_TOOLTIP)).toBeInTheDocument();
    expect(FAILURE_RATE_TOOLTIP).toContain(
      'Until the SDKs mark cancelled requests, they count as network failures.'
    );
  });

  it('shows a spinner while loading', () => {
    renderPanel([BASE], true);

    expect(
      screen.getByTestId('digitalExperienceMobileNetworkEndpointsLoading')
    ).toBeInTheDocument();
  });

  it('shows the empty state without endpoints', () => {
    renderPanel([]);

    expect(screen.getByTestId('digitalExperienceMobileNetworkEndpointsEmpty')).toBeInTheDocument();
  });

  describe('on a phone', () => {
    const { innerWidth } = window;

    beforeEach(() => {
      // EUI lays a table out as cards below its `m` breakpoint.
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    });

    afterEach(() => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth });
    });

    it('folds the failure classes under the failure rate, in a collapsed breakdown', async () => {
      renderPanel([FAILING]);

      expect(screen.queryByTestId('digitalExperienceMobileNetworkClientErrors')).toBeNull();
      expect(screen.getByTestId('digitalExperienceMobileNetworkFailureRate')).toHaveTextContent(
        '30%'
      );
      const breakdown = screen.getByTestId('digitalExperienceMobileNetworkFailureBreakdown');
      const toggle = within(breakdown).getByRole('button', { name: 'Failure breakdown' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');

      await userEvent.click(toggle);

      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(breakdown).toHaveTextContent('3 of 10 requests with a known outcome failed');
      expect(breakdown).toHaveTextContent('4xx1');
      expect(breakdown).toHaveTextContent('5xx1');
      expect(breakdown).toHaveTextContent('Network failures1');
    });

    it('says request, not requests, for a single known outcome', async () => {
      renderPanel([
        {
          ...BASE,
          count: 1,
          withOutcome: 1,
          serverErrors: 1,
          failureRate: 1,
          slowestRequest: SLOWEST,
        },
      ]);

      const breakdown = screen.getByTestId('digitalExperienceMobileNetworkFailureBreakdown');
      await userEvent.click(within(breakdown).getByRole('button', { name: 'Failure breakdown' }));

      expect(breakdown).toHaveTextContent('1 of 1 request with a known outcome failed');
    });

    it('has no breakdown without a known outcome', () => {
      renderPanel([{ ...BASE, withOutcome: 0, failureRate: null }]);

      expect(screen.queryByTestId('digitalExperienceMobileNetworkFailureBreakdown')).toBeNull();
    });
  });
});
