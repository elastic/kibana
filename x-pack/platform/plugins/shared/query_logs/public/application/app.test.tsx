/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderWithKibanaRenderContext } from '@kbn/test-jest-helpers';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import { openAppMenuOverflow } from '@kbn/app-header/test_helpers';
import { docLinksServiceMock, httpServiceMock } from '@kbn/core/public/mocks';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import type {
  QueryLogDetails,
  QueryLogsStatusResponse,
  QueryLogsSummary,
} from '../../common/types';
import { QueryLogsApp } from './app';

const docLinks = docLinksServiceMock.createStartContract();
const queryLogsDocsUrl = docLinks.links.management.queryLogs;
const summary: QueryLogsSummary = {
  from: 0,
  to: 86400000,
  intervalMs: 3600000,
  total: 120,
  slow: 12,
  problems: 3,
  failed: 2,
  timedOut: 1,
  partial: 1,
  hidden: 0,
  hiddenProblems: 0,
  median: 42,
  p95: 675,
  clusters: [{ uuid: 'a', name: 'Production' }, { uuid: 'b' }],
  buckets: [{ timestamp: 0, count: 120, problems: 3, median: 42, p95: 675 }],
};

const emptySummary: QueryLogsSummary = {
  ...summary,
  total: 0,
  slow: 0,
  problems: 0,
  failed: 0,
  timedOut: 0,
  partial: 0,
  median: null,
  p95: null,
  buckets: Array.from({ length: summary.to / summary.intervalMs }, (_, index) => ({
    timestamp: index * summary.intervalMs,
    count: 0,
    problems: 0,
    median: null,
    p95: null,
  })),
};

const createHttp = () => {
  const http = httpServiceMock.createStartContract();
  const getStatus = jest.fn().mockResolvedValue({ state: 'enabled' });
  const getSummary = jest.fn().mockResolvedValue(summary);
  const getQueries = jest.fn().mockResolvedValue([]);
  const getSources = jest.fn().mockResolvedValue([]);
  const getDetails = jest.fn();
  const routes = new Map([
    ['/internal/query_logs/status', getStatus],
    ['/internal/query_logs/summary', getSummary],
    ['/internal/query_logs/queries', getQueries],
    ['/internal/query_logs/sources', getSources],
    ['/internal/query_logs/queries/one', getDetails],
  ]);
  http.get.mockImplementation(async (...args: unknown[]) => {
    const [path, options] = args;
    const route = routes.get(String(path));
    if (!route) throw new Error(`Unexpected request: ${path}`);
    return route(options);
  });
  return { http, getStatus, getSummary, getQueries, getSources, getDetails };
};

const renderApp = (
  http: ReturnType<typeof httpServiceMock.createStartContract>,
  props: Partial<React.ComponentProps<typeof QueryLogsApp>> = {}
) =>
  renderWithKibanaRenderContext(
    <MockAppHeaderProvider>
      <QueryLogsApp
        deployment="selfManaged"
        timeZone="UTC"
        docLinks={docLinks}
        http={http}
        {...props}
      />
    </MockAppHeaderProvider>
  );

describe('QueryLogsApp', () => {
  it.each([
    ['Problems: 3', 'any'],
    ['Failed: 2', 'failed'],
    ['Timed out: 1', 'timedOut'],
    ['Partial results: 1', 'partial'],
    ['Slow queries: 12', 'slow'],
  ])('opens %s from Sources and clears unrelated filters', async (label, filter) => {
    const user = userEvent.setup();
    const { http, getSummary, getQueries } = createHttp();
    renderApp(http);
    await user.selectOptions(await screen.findByLabelText('Query type'), 'sql');
    await user.click(screen.getByRole('tab', { name: 'Sources' }));
    await user.click(screen.getByRole('button', { name: `View queries for ${label}` }));
    expect(screen.getByLabelText('Query type')).toHaveValue('');
    expect(screen.getByLabelText('Problem type')).toHaveValue(filter === 'slow' ? '' : filter);
    expect(getQueries).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: {
          range: '24h',
          to: summary.to,
          sortDirection: 'desc',
          ...(filter === 'slow'
            ? { slowOnly: true, sortField: 'duration' }
            : { problem: filter, sortField: 'timestamp' }),
        },
      })
    );
    expect(getSummary).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.getByRole('tabpanel', { name: 'Recent queries' })).toHaveFocus()
    );
  });

  it('can reveal a background-only selection and carries the scope to both tables', async () => {
    const user = userEvent.setup();
    const { http, getSummary, getQueries, getSources } = createHttp();
    getSummary.mockResolvedValueOnce({ ...emptySummary, hidden: 120, hiddenProblems: 3 });
    renderApp(http, { deployment: 'ech' });
    const note = await screen.findByText(/Turn on Include background activity/);
    expect(note).toBeVisible();
    expect(screen.getByText('120 background queries hidden, 3 with problems')).toBeVisible();
    expect(screen.getByText('Logged queries')).toBeVisible();
    expect(screen.getAllByText('0')).toHaveLength(3);
    expect(screen.getByText('Not available')).toBeVisible();
    expect(screen.getByText('p95: Not available')).toBeVisible();
    expect(screen.queryByRole('button', { name: /View queries for/ })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Recent queries' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(await screen.findByText('No queries match this selection.')).toBeVisible();
    expect(getSources).not.toHaveBeenCalled();
    const name = 'Include background activity';
    const toggle = screen.getByRole('switch', { name });
    expect(toggle).not.toBeChecked();
    expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    await user.click(toggle);
    expect(await screen.findByText('120')).toBeVisible();
    expect(note).not.toBeInTheDocument();
    const included = expect.objectContaining({
      query: expect.objectContaining({ includeBackground: true }),
    });
    expect(getSummary).toHaveBeenLastCalledWith(included);
    expect(getQueries).toHaveBeenLastCalledWith(included);
    await user.click(screen.getByRole('tab', { name: 'Sources' }));
    expect(getSources).toHaveBeenLastCalledWith(included);
  });

  it('does not show stale metrics while switching scope or after a failed switch', async () => {
    const user = userEvent.setup();
    const { http, getSummary } = createHttp();
    const pending = Promise.withResolvers<QueryLogsSummary>();
    getSummary
      .mockResolvedValueOnce(summary)
      .mockReturnValueOnce(pending.promise)
      .mockRejectedValueOnce(new Error('private'));
    renderApp(http);
    await screen.findByText('120');
    await user.click(screen.getByRole('switch', { name: 'Include background activity' }));
    expect(screen.queryByText('120')).not.toBeInTheDocument();
    await act(async () => pending.reject(new Error('private')));
    expect(await screen.findByText(/Unable to load query performance/)).toBeVisible();
    expect(screen.queryByText('120')).not.toBeInTheDocument();
    // Switching back restores the last results for that scope, even if the reload fails.
    await user.click(screen.getByRole('switch', { name: 'Include background activity' }));
    expect(await screen.findByText(/Showing previous results/)).toBeVisible();
    expect(screen.getByText('120')).toBeInTheDocument();
  });

  it('loads sources when that tab opens and keeps recent query filters', async () => {
    const user = userEvent.setup();
    const { http, getSources, getQueries, getSummary } = createHttp();
    getSources.mockResolvedValue([
      { apiKey: 'reports', user: 'Alice', count: 31, p95: 18, problems: 2 },
      { user: 'Bob', count: 22, p95: 0, problems: 0 },
      { count: 1, p95: null, problems: 0 },
    ]);
    renderApp(http);
    await user.click(await screen.findByRole('switch', { name: 'Slow only' }));
    expect(getSources).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: 'Open in Discover' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Sources' }));
    expect(getSources).toHaveBeenCalledWith(
      expect.objectContaining({ query: { range: '24h', to: summary.to } })
    );
    expect(await screen.findByText('reports')).toBeInTheDocument();
    expect(screen.getByText('Owner: Alice')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
    expect(screen.getByText('18 ms')).toBeInTheDocument();
    expect(screen.getAllByText('Not available')).toHaveLength(2);
    expect(screen.queryByRole('switch', { name: 'Slow only' })).not.toBeInTheDocument();
    expect(getSummary).toHaveBeenCalledTimes(1);
    const requests = getQueries.mock.calls.length;
    await user.selectOptions(screen.getByLabelText('Cluster'), 'a');
    await screen.findByText('reports');
    expect(getSources).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: { range: '24h', to: summary.to, clusterUuid: 'a' },
      })
    );
    expect(getQueries).toHaveBeenCalledTimes(requests);
    await user.click(screen.getByRole('tab', { name: 'Recent queries' }));
    expect(screen.getByRole('switch', { name: 'Slow only' })).toBeChecked();
    expect(screen.queryByText('Owner: Alice')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Source')).not.toBeInTheDocument();
  });

  it('cancels pending sources on tab change and keeps source failures local', async () => {
    const user = userEvent.setup();
    const { http, getSources } = createHttp();
    getSources
      .mockReturnValueOnce(new Promise(() => {}))
      .mockRejectedValueOnce(new Error('private'));
    renderApp(http);
    const tab = await screen.findByRole('tab', { name: 'Sources' });
    expect(getSources).not.toHaveBeenCalled();
    await user.click(tab);
    await waitFor(() => expect(getSources).toHaveBeenCalled());
    await user.click(screen.getByRole('tab', { name: 'Recent queries' }));
    expect(getSources.mock.calls[0][0].signal.aborted).toBe(true);
    await user.click(tab);
    expect(await screen.findByText(/Unable to load sources/)).toBeInTheDocument();
    expect(screen.queryByText('private')).not.toBeInTheDocument();
    expect(screen.getByText('Logged queries')).toBeInTheDocument();
  });

  it('updates the Discover link with the table filters and hides it on Sources', async () => {
    const user = userEvent.setup();
    const { http } = createHttp();
    const getRedirectUrl = jest.fn().mockReturnValue('/app/r/discover');
    renderApp(http, { discoverLocator: { getRedirectUrl } });
    await user.selectOptions(await screen.findByLabelText('Query type'), 'esql');
    expect(screen.getByRole('link', { name: 'Open in Discover' })).toHaveAttribute(
      'href',
      '/app/r/discover'
    );
    expect(getRedirectUrl).toHaveBeenLastCalledWith(
      expect.objectContaining({
        filters: expect.arrayContaining([
          expect.objectContaining({ query: { term: { 'elasticsearch.querylog.type': 'esql' } } }),
        ]),
      })
    );
    await user.click(screen.getByRole('tab', { name: 'Sources' }));
    expect(await screen.findByText('No sources found.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open in Discover' })).not.toBeInTheDocument();
  });

  describe('query details', () => {
    const setup = () => {
      const { http, getDetails, getQueries } = createHttp();
      getQueries.mockResolvedValue([
        {
          id: 'one',
          timestamp: 123,
          duration: 0,
          indices: ['logs'],
          queryType: 'dsl',
          problem: true,
        },
      ]);
      renderApp(http);
      const user = userEvent.setup();
      return {
        getDetails,
        open: async () =>
          user.click(await screen.findByRole('button', { name: /View query details/ })),
        close: async () => user.click(await screen.findByRole('button', { name: 'Close' })),
      };
    };

    it('loads only on demand, renders logged text literally and omits absent fields', async () => {
      const { getDetails, open, close } = setup();
      const pending = Promise.withResolvers<QueryLogDetails>();
      getDetails.mockReturnValueOnce(pending.promise);
      await screen.findByText('0 ms');
      expect(getDetails).not.toHaveBeenCalled();
      await open();
      expect(await screen.findByText('Query details')).toBeInTheDocument();
      expect(getDetails).toHaveBeenCalledTimes(1);
      pending.resolve({
        query: '<b>logged text</b>',
        errorType: 'failure',
        errorMessage: 'message',
        cpuNs: 0,
        timedOut: false,
        opaqueId: '12345678901234567890',
      });
      expect(await screen.findByText('<b>logged text</b>')).toBeInTheDocument();
      expect(screen.getByText('failure: message')).toBeInTheDocument();
      expect(screen.getByText('12345678901234567890')).toBeInTheDocument();
      expect(screen.getByText('CPU time')).toBeInTheDocument();
      expect(screen.getAllByText('Timed out')).toHaveLength(2);
      expect(screen.queryByText('Cancelled')).not.toBeInTheDocument();
      expect(screen.queryByText('Peak memory')).not.toBeInTheDocument();
      await close();
      expect(screen.queryByText('Query details')).not.toBeInTheDocument();
    });

    it('cancels on close and ignores late data after reopening', async () => {
      const { open, close, getDetails } = setup();
      const pending = Promise.withResolvers<QueryLogDetails>();
      getDetails.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ query: 'current' });
      await open();
      const { signal } = getDetails.mock.calls[0][0];
      await close();
      expect(signal.aborted).toBe(true);
      await open();
      expect(await screen.findByText('current')).toBeInTheDocument();
      await act(async () => pending.resolve({ query: 'late' }));
      expect(screen.queryByText('late')).not.toBeInTheDocument();
    });

    it.each([
      [404, 'This query log is no longer available'],
      [500, 'Unable to load query details'],
    ])('recovers after a %i without displaying the server error', async (status, message) => {
      const { getDetails, open, close } = setup();
      getDetails
        .mockRejectedValueOnce({ response: { status }, message: 'private details' })
        .mockResolvedValueOnce({ query: 'retried' });
      await open();
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(screen.queryByText('private details')).not.toBeInTheDocument();
      await close();
      await open();
      expect(await screen.findByText('retried')).toBeInTheDocument();
    });
  });

  it('loads the status on mount and shows a spinner while the request is pending', async () => {
    const { http, getStatus, getSummary } = createHttp();
    renderApp(http);

    expect(screen.getByLabelText('Loading query logs status')).toBeInTheDocument();
    expect(getStatus).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Logged queries')).toBeInTheDocument();
    expect(getSummary).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: { range: '24h', to: expect.any(Number) },
      })
    );
    expect(screen.getByText('120')).toBeInTheDocument();
    expect(screen.getByText('42 ms')).toBeInTheDocument();
    expect(screen.getByText('p95: 675 ms')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.queryByTestId('queryLogsManageInCloudLink')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Loading query logs status')).not.toBeInTheDocument();
  });

  it('filters, sorts and clears recent queries without reloading the summary', async () => {
    const user = userEvent.setup();
    const { http, getSummary, getQueries } = createHttp();
    const row = {
      id: 'one',
      timestamp: 123,
      duration: 0,
      indices: [],
      userOrApiKey: 'Alice',
      queryType: 'esql',
      problem: false,
    };
    getQueries.mockResolvedValueOnce([row]);
    renderApp(http);
    expect(await screen.findByText('Alice')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Recent queries' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByText('0 ms')).toBeInTheDocument();
    expect(screen.getAllByText('Not available')).toHaveLength(2);
    const scope = { range: '24h', to: summary.to };
    const expectList = (query: object) =>
      expect(getQueries).toHaveBeenLastCalledWith(
        expect.objectContaining({ query: expect.objectContaining({ ...scope, ...query }) })
      );
    expectList({ sortField: 'timestamp', sortDirection: 'desc' });
    await user.selectOptions(screen.getByLabelText('Problem type'), 'any');
    expect(await screen.findByText('No queries match this selection.')).toBeInTheDocument();
    expect(screen.queryByText('Alice')).not.toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Slow only' }));
    await user.selectOptions(screen.getByLabelText('Query type'), 'sql');
    expectList({ problem: 'any', slowOnly: true, queryType: 'sql' });
    await user.click(screen.getByRole('button', { name: /Duration/i }));
    expectList({ sortField: 'duration', queryType: 'sql' });
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expectList({ sortField: 'duration' });
    expect(screen.getByLabelText('Query type')).toHaveValue('');
    expect(screen.getByLabelText('Problem type')).toHaveValue('');
    expect(screen.getByRole('switch', { name: 'Slow only' })).not.toBeChecked();
    expect(getSummary).toHaveBeenCalledTimes(1);
    expect(screen.getByText('120')).toBeInTheDocument();
  });

  it('opens recent queries for one source and clears that filter', async () => {
    const user = userEvent.setup();
    const { http, getSummary, getQueries, getSources } = createHttp();
    getSources.mockResolvedValue([
      { apiKey: 'reports', user: 'Alice', count: 31, p95: 18, problems: 2 },
      { apiKey: 'reports', count: 4, p95: 1, problems: 0 },
      { user: 'Bob', count: 22, p95: 0, problems: 0 },
      { count: 1, p95: null, problems: 0 },
    ]);
    renderApp(http);
    expect(screen.queryByLabelText('Source')).not.toBeInTheDocument();
    await user.click(await screen.findByRole('tab', { name: 'Sources' }));
    expect(
      await screen.findByRole('button', { name: 'View queries for reports, owner Alice' })
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'View queries for reports' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'View queries for Bob' })).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'View queries for Not available' })
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'View queries for reports, owner Alice' }));
    expect(getQueries).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: expect.objectContaining({
          source: 'reports',
          sourceKind: 'apiKey',
          sourceOwner: 'Alice',
        }),
      })
    );
    expect(getSummary).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Source: reports, owner Alice')).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole('tabpanel', { name: 'Recent queries' })).toHaveFocus()
    );
    await user.selectOptions(screen.getByLabelText('Cluster'), 'a');
    expect(getQueries).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: expect.objectContaining({
          clusterUuid: 'a',
          source: 'reports',
          sourceKind: 'apiKey',
          sourceOwner: 'Alice',
        }),
      })
    );
    await user.click(screen.getByRole('tab', { name: 'Sources' }));
    await user.click(await screen.findByRole('button', { name: 'View queries for reports' }));
    expect(getQueries).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: expect.objectContaining({ source: 'reports', sourceKind: 'apiKey' }),
      })
    );
    expect(getQueries).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: expect.not.objectContaining({ sourceOwner: expect.anything() }),
      })
    );
    expect(screen.getByText('Source: reports')).toBeVisible();
    await user.click(screen.getByRole('tab', { name: 'Sources' }));
    await user.click(await screen.findByRole('button', { name: 'View queries for Bob' }));
    expect(getQueries).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: expect.objectContaining({ source: 'Bob', sourceKind: 'user' }),
      })
    );
    expect(screen.getByText('Source: Bob')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(getQueries).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: {
          range: '24h',
          to: summary.to,
          clusterUuid: 'a',
          sortField: 'timestamp',
          sortDirection: 'desc',
        },
      })
    );
    expect(screen.queryByText(/Source:/)).not.toBeInTheDocument();
  });

  it('warns when this cluster stopped logging and hides the warning for another cluster', async () => {
    const user = userEvent.setup();
    const { http, getStatus } = createHttp();
    getStatus.mockResolvedValue({
      state: 'enabled',
      loggingEnabled: false,
      clusterUuid: 'a',
    });
    renderApp(http);

    const note = await screen.findByText(/Query logging is off for this cluster/);
    expect(note).toBeVisible();
    expect(screen.getByRole('link', { name: 'Read the guide' })).toHaveAttribute(
      'href',
      queryLogsDocsUrl
    );
    expect(screen.getByText(/Logging settings, retention and shipping delays/)).toBeVisible();

    await user.selectOptions(screen.getByLabelText('Cluster'), 'b');
    expect(note).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Cluster'), 'a');
    expect(screen.getByText(/Query logging is off for this cluster/)).toBeVisible();
  });

  it('does not warn when logging is off for a cluster that has no logs', async () => {
    const { http, getStatus } = createHttp();
    getStatus.mockResolvedValue({
      state: 'enabled',
      loggingEnabled: false,
      clusterUuid: 'other',
    });
    renderApp(http);

    expect(await screen.findByText('120')).toBeVisible();
    expect(screen.queryByText(/Query logging is off/)).not.toBeInTheDocument();
  });

  it('keeps table filters and sorting when the time range or cluster changes', async () => {
    const user = userEvent.setup();
    const { http, getQueries } = createHttp();
    renderApp(http);
    await user.click(await screen.findByRole('switch', { name: 'Slow only' }));
    await user.click(screen.getByRole('button', { name: /Duration/i }));
    const kept = { slowOnly: true, sortField: 'duration' };

    await user.selectOptions(screen.getByLabelText('Time range'), '7d');
    expect(await screen.findByRole('switch', { name: 'Slow only' })).toBeChecked();
    expect(getQueries).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: expect.objectContaining({ ...kept, range: '7d' }) })
    );
    await user.selectOptions(screen.getByLabelText('Cluster'), 'a');
    expect(await screen.findByRole('switch', { name: 'Slow only' })).toBeChecked();
    expect(getQueries).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: expect.objectContaining({ ...kept, clusterUuid: 'a' }) })
    );
  });

  it('keeps the overview visible on a list error and retries with the refreshed time', async () => {
    const user = userEvent.setup();
    const { http, getSummary, getQueries } = createHttp();
    getSummary
      .mockResolvedValueOnce(summary)
      .mockResolvedValueOnce({ ...summary, to: summary.to + 1 });
    getQueries.mockRejectedValueOnce(new Error('private details'));
    renderApp(http);
    expect(await screen.findByText(/Unable to load recent queries/)).toBeInTheDocument();
    expect(screen.getByText('120')).toBeInTheDocument();
    expect(screen.queryByText('private details')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText('No queries match this selection.')).toBeInTheDocument();
    expect(getQueries).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: expect.objectContaining({ to: summary.to + 1 }) })
    );
  });

  it('shows the sample request and shipper guidance while waiting on self-managed', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue({ state: 'waiting' });
    renderApp(http);

    const prompt = await screen.findByTestId('queryLogsWaitingPrompt');
    expect(prompt).toContainElement(screen.getByText('Waiting for data'));
    expect(screen.getByText('Query logging is on.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'No query logs found' })).toBeInTheDocument();
    expect(screen.getByText(/meets your query logging settings/)).toBeInTheDocument();
    expect(screen.getByText(/Elastic Agent or Filebeat.*another cluster/)).toBeInTheDocument();
    expect(prompt).toHaveTextContent('$ES_URL/$INDEX/_search?size=0');
    expect(screen.queryByTestId('queryLogsManageInCloudLink')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Read the guide/ })).toHaveAttribute(
      'href',
      queryLogsDocsUrl
    );
  });

  it('shows the destination guidance and Manage in Cloud link while waiting on ECH', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue({ state: 'waiting' });
    const cloudDeploymentUrl = 'https://cloud.example.com/deployments/abc';
    renderApp(http, { deployment: 'ech', cloudDeploymentUrl });

    expect(await screen.findByText(/Logs and metrics.*another deployment/)).toBeInTheDocument();
    await openAppMenuOverflow();
    expect(screen.getByTestId('queryLogsManageInCloudLink')).toHaveAttribute(
      'href',
      cloudDeploymentUrl
    );
  });

  it('keeps the prompt visible while checking and removes the waiting status when logs arrive', async () => {
    const user = userEvent.setup();
    const { http, getStatus } = createHttp();
    const check = Promise.withResolvers<QueryLogsStatusResponse>();
    getStatus.mockResolvedValueOnce({ state: 'waiting' }).mockReturnValueOnce(check.promise);
    renderApp(http);

    const button = await screen.findByRole('button', { name: 'Check again' });
    await user.click(button);
    expect(getStatus).toHaveBeenCalledTimes(2);
    expect(button).toBeDisabled();
    expect(screen.getByText('No query logs found')).toBeInTheDocument();
    check.resolve({ state: 'enabled' });
    expect(await screen.findByText('Logged queries')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Query logs' })).toBeInTheDocument();
    expect(screen.queryByText('Waiting for data')).not.toBeInTheDocument();
  });

  it('keeps the cluster and time controls available when there are no logs in scope', async () => {
    const user = userEvent.setup();
    const { http, getSummary, getSources } = createHttp();
    getSummary.mockResolvedValueOnce(summary).mockResolvedValue({ ...emptySummary, clusters: [] });
    renderApp(http);
    await user.selectOptions(await screen.findByLabelText('Cluster'), 'a');
    expect(await screen.findByText(/No query logs found for this selection/)).toBeInTheDocument();
    expect(screen.getByText('Logged queries')).toBeVisible();
    expect(screen.getAllByText('0')).toHaveLength(3);
    expect(await screen.findByText('No queries match this selection.')).toBeVisible();
    expect(getSources).not.toHaveBeenCalled();
    await user.click(screen.getByRole('tab', { name: 'Sources' }));
    expect(await screen.findByText('No sources found.')).toBeVisible();
    expect(getSources).toHaveBeenCalledWith(
      expect.objectContaining({
        query: { range: '24h', to: summary.to, clusterUuid: 'a' },
      })
    );
    await user.selectOptions(screen.getByLabelText('Time range'), '7d');
    expect(getSummary).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: { range: '7d', clusterUuid: 'a', to: expect.any(Number) },
      })
    );
    expect(screen.getByLabelText('Cluster')).toHaveValue('a');
  });

  it('ignores a late response after switching clusters again', async () => {
    const user = userEvent.setup();
    const { http, getSummary, getQueries } = createHttp();
    const firstCluster = Promise.withResolvers<QueryLogsSummary>();
    getSummary
      .mockResolvedValueOnce(summary)
      .mockReturnValueOnce(firstCluster.promise)
      .mockResolvedValueOnce({ ...summary, total: 80 });
    renderApp(http);

    const cluster = await screen.findByLabelText('Cluster');
    await user.selectOptions(cluster, 'a');
    await user.selectOptions(cluster, 'b');
    expect(await screen.findByText('80')).toBeInTheDocument();
    expect(getQueries).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: expect.objectContaining({ clusterUuid: 'b', range: '24h', to: summary.to }),
      })
    );

    await act(async () => {
      firstCluster.resolve({ ...summary, total: 40 });
      await firstCluster.promise;
    });
    expect(screen.getByText('80')).toBeInTheDocument();
    expect(screen.queryByText('40')).not.toBeInTheDocument();
  });

  it('hides previous results when loading a different time range fails', async () => {
    const user = userEvent.setup();
    const { http, getSummary } = createHttp();
    getSummary.mockResolvedValueOnce(summary).mockRejectedValueOnce(new Error());
    renderApp(http);

    expect(await screen.findByText('120')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Time range'), '7d');
    expect(await screen.findByText(/Unable to load query performance/)).toBeInTheDocument();
    expect(screen.queryByText('Logged queries')).not.toBeInTheDocument();
  });

  it('can retry the summary and retains the previous results on refresh failure', async () => {
    const user = userEvent.setup();
    const { http, getSummary } = createHttp();
    getSummary
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce(summary)
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce({ ...summary, total: 125 });
    renderApp(http);
    expect(await screen.findByText(/Unable to load query performance/)).toBeInTheDocument();
    const refresh = screen.getByRole('button', { name: 'Refresh' });
    await user.click(refresh);
    expect(await screen.findByText('120')).toBeInTheDocument();
    await user.click(refresh);
    expect(await screen.findByText(/Showing previous results/)).toBeInTheDocument();
    expect(screen.getByText('120')).toBeInTheDocument();
    await user.click(refresh);
    expect(await screen.findByText('125')).toBeInTheDocument();
    expect(screen.queryByText(/Showing previous results/)).not.toBeInTheDocument();
  });

  it('offers Manage in Cloud on the ECH overview', async () => {
    const { http, getSummary } = createHttp();
    getSummary.mockResolvedValue({ ...summary, median: null });
    const cloudDeploymentUrl = 'https://cloud.example.com/deployments/abc';
    renderApp(http, { deployment: 'ech', cloudDeploymentUrl });
    expect(await screen.findByText('Not available')).toBeInTheDocument();
    await openAppMenuOverflow();
    expect(screen.getByTestId('queryLogsManageInCloudLink')).toHaveAttribute(
      'href',
      cloudDeploymentUrl
    );
  });

  it('allows another check after an inline error and clears it when still waiting', async () => {
    const user = userEvent.setup();
    const http = httpServiceMock.createStartContract();
    const retry = Promise.withResolvers<QueryLogsStatusResponse>();
    http.get
      .mockResolvedValueOnce({ state: 'waiting' })
      .mockRejectedValueOnce({ body: { message: 'Cluster unavailable' } })
      .mockReturnValueOnce(retry.promise);
    renderApp(http);

    const button = await screen.findByRole('button', { name: 'Check again' });
    await user.click(button);
    expect(await screen.findByText('Unable to check for query logs.')).toBeInTheDocument();
    expect(screen.queryByText('Cluster unavailable')).not.toBeInTheDocument();
    expect(button).toBeEnabled();
    await user.click(button);
    expect(button).toBeDisabled();
    retry.resolve({ state: 'waiting' });
    await waitFor(() => expect(button).toBeEnabled());
    expect(screen.queryByText('Unable to check for query logs.')).not.toBeInTheDocument();
  });

  it.each<[QueryLogsStatusResponse, string]>([
    [
      { state: 'noAccess', missingPrivilege: 'read' },
      'Missing Elasticsearch index privilege read on logs-elasticsearch.querylog-*.',
    ],
    [
      { state: 'noAccess', missingPrivilege: 'monitor' },
      'Missing Elasticsearch cluster privilege monitor. Kibana needs it to check whether query logging is enabled when no logs are available.',
    ],
  ])('explains the missing %j privilege', async (status, explanation) => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue(status);
    renderApp(http);

    expect(await screen.findByTestId('queryLogsNoAccessPrompt')).toBeInTheDocument();
    expect(screen.getByText('Contact your administrator for access')).toBeInTheDocument();
    expect(
      screen.getByText(
        (_, element) => element?.tagName === 'P' && element.textContent === explanation
      )
    ).toBeInTheDocument();
  });

  it('shows Cloud setup steps and a deployment link when not enabled on ECH', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue({ state: 'notEnabled' });
    renderApp(http, {
      deployment: 'ech',
      cloudDeploymentUrl: 'https://cloud.example.com/deployments/abc',
    });

    expect(await screen.findByTestId('queryLogsNotEnabledPrompt')).toBeInTheDocument();
    const setupSteps = screen.getAllByRole('listitem');
    expect(setupSteps[0]).toHaveTextContent('Turn on Logs and metrics');
    expect(setupSteps[1]).toHaveTextContent('elasticsearch.querylog.enabled');
    expect(screen.getByTestId('queryLogsGoToDeploymentLink')).toHaveAttribute(
      'href',
      'https://cloud.example.com/deployments/abc'
    );
    expect(screen.getByTestId('queryLogsGoToDocsLink')).toHaveAttribute('href', queryLogsDocsUrl);
  });

  it('shows shipper setup steps and no deployment link when not enabled on self-managed', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue({ state: 'notEnabled' });
    renderApp(http);

    expect(await screen.findByTestId('queryLogsNotEnabledPrompt')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Query logging is configured in Elasticsearch. Follow these steps to enable it and send query logs to this cluster.'
      )
    ).toBeInTheDocument();
    const setupSteps = screen.getAllByRole('listitem');
    expect(setupSteps[0]).toHaveTextContent(
      'In Dev Tools, set elasticsearch.querylog.enabled to true.'
    );
    expect(
      within(setupSteps[0]).getByText(
        (_, element) =>
          element?.tagName === 'CODE' &&
          element.textContent?.includes('PUT _cluster/settings') === true
      )
    ).toHaveTextContent('"elasticsearch.querylog.enabled": true');
    expect(setupSteps[1]).toHaveTextContent(
      'Elasticsearch writes these logs to *_querylog.json and does not index that file. Ship it to this cluster with the Elasticsearch integration in Elastic Agent, or with the Filebeat querylog fileset.'
    );
    expect(screen.queryByTestId('queryLogsGoToDeploymentLink')).not.toBeInTheDocument();
    expect(screen.getByTestId('queryLogsGoToDocsLink')).toHaveAttribute('href', queryLogsDocsUrl);
  });

  it('shows a generic message when loading the status fails and can try again', async () => {
    const user = userEvent.setup();
    const { http, getStatus } = createHttp();
    const retry = Promise.withResolvers<QueryLogsStatusResponse>();
    getStatus
      .mockRejectedValueOnce({ body: { message: 'Cluster unavailable' } })
      .mockReturnValueOnce(retry.promise);
    renderApp(http);

    expect(await screen.findByText('Unable to load query logs.')).toBeInTheDocument();
    expect(screen.queryByText('Cluster unavailable')).not.toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Try again' });
    await user.click(button);
    expect(button).toBeDisabled();
    retry.resolve({ state: 'enabled' });
    expect(await screen.findByText('Logged queries')).toBeInTheDocument();
    expect(screen.queryByText('Unable to load query logs.')).not.toBeInTheDocument();
  });
});
