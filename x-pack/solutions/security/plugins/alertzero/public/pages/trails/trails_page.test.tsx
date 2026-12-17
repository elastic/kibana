/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { Router } from '@kbn/shared-ux-router';
import { createMemoryHistory } from 'history';
import type { MemoryHistory } from 'history';
import {
  ALERTZERO_TRAILS_SUMMARY_URL,
  ALERTZERO_TRAILS_URL,
  MAX_TRAIL_VERDICT_SCAN,
} from '@kbn/alertzero-common';
import type { TrailListResponse, TrailRunGroup, TrailSummary } from '@kbn/alertzero-common';
import { PROPOSALS_UI_CAPABILITY_SHOW } from '@kbn/proposals-common';
import { TrailsPage } from './trails_page';

jest.mock('./graph/use_trail_links', () => ({
  useTrailLinks: () => ({
    getRuleHref: (ruleId?: string) => (ruleId ? `/app/rule/${ruleId}` : undefined),
    getRunHref: (workflowId: string, executionId: string) => `/app/wf/${workflowId}/${executionId}`,
  }),
}));
jest.mock('./trail_flyout', () => ({
  TrailFlyout: ({
    batchExecutionId,
    alertId,
    openedFromProposalId,
    view,
    pinnedAlertId,
    onlyPath,
    onClose,
    onViewChange,
    onPinChange,
    onOnlyPathChange,
  }: {
    batchExecutionId?: string;
    alertId?: string;
    openedFromProposalId?: string;
    view: 'summary' | 'graph';
    pinnedAlertId?: string;
    onlyPath: boolean;
    onClose: () => void;
    onViewChange: (next: 'summary' | 'graph') => void;
    onPinChange: (alertId: string | undefined, batchExecutionId: string) => void;
    onOnlyPathChange: (onlyPath: boolean) => void;
  }) => (
    <div
      data-test-subj="trailFlyoutStub"
      data-trail={batchExecutionId}
      data-alert={alertId}
      data-proposal={openedFromProposalId}
      data-view={view}
      data-pin={pinnedAlertId}
      data-only={String(onlyPath)}
    >
      <button
        data-test-subj="trailFlyoutStubPin"
        onClick={() => onPinChange('pinned-2', 'resolved-batch')}
      />
      <button
        data-test-subj="trailFlyoutStubUnpin"
        onClick={() => onPinChange(undefined, 'resolved-batch')}
      />
      <button data-test-subj="trailFlyoutStubOnly" onClick={() => onOnlyPathChange(!onlyPath)} />
      <button data-test-subj="trailFlyoutStubClose" onClick={onClose} />
      <button data-test-subj="trailFlyoutStubGraph" onClick={() => onViewChange('graph')} />
      <button data-test-subj="trailFlyoutStubSummary" onClick={() => onViewChange('summary')} />
    </div>
  ),
}));
jest.mock('../../hooks/use_alertzero_doc_title', () => ({ useAlertZeroDocTitle: jest.fn() }));

interface ListQuery {
  range: string;
  page: number;
  perPage: number;
  verdict: TrailRunGroup;
}

/** The requests the page made, by URL. */
let get: jest.Mock;
let responses: (query: ListQuery) => TrailListResponse | Promise<TrailListResponse>;

const listQueries = (): ListQuery[] =>
  get.mock.calls.filter(([url]) => url === ALERTZERO_TRAILS_URL).map(([, { query }]) => query);

const summary: TrailSummary = {
  range: '24h',
  unit: 'alerts',
  truePositive: 1,
  falsePositive: 2,
  inconclusive: 3,
  failed: 4,
  pendingProposals: 5,
};

const VERDICT_TOTALS = { true_positive: 45, false_positive: 25, other: 3 };

const run = (batchExecutionId: string, ruleName: string) => ({
  batchExecutionId,
  workflowId: 'system-security-floor-alert-triage-batch',
  startedAt: '2026-11-20T10:00:00.000Z',
  status: 'completed',
  ruleName,
  verdictCounts: { true_positive: 2, false_positive: 1 },
});

/** The True positive panel lists exec-1 over three pages, the False positive panel exec-2 over two. */
const defaultResponses = ({ verdict, page, perPage }: ListQuery): TrailListResponse =>
  verdict === 'false_positive'
    ? {
        items: [run('exec-2', 'Port Scan')],
        total: 25,
        page,
        perPage,
        verdictTotals: VERDICT_TOTALS,
      }
    : {
        items: [run(verdict === 'other' ? 'exec-3' : 'exec-1', 'Suspicious Login')],
        total: verdict === 'other' ? 3 : 45,
        page,
        perPage,
        verdictTotals: VERDICT_TOTALS,
      };

const services = (canReadProposals: boolean) => ({
  http: { get: (...args: unknown[]) => get(...args) },
  uiSettings: { get: () => 'UTC' },
  application: {
    capabilities: { proposals: { [PROPOSALS_UI_CAPABILITY_SHOW]: canReadProposals } },
  },
});

/** Renders the page and lets the requests of its first render settle inside `act`. */
const renderPage = async (
  initialEntry = '/trails',
  renderFlyout?: React.ComponentProps<typeof TrailsPage>['renderFlyout'],
  canReadProposals = true
): Promise<{ history: MemoryHistory }> => {
  const history = createMemoryHistory({ initialEntries: [initialEntry] });
  const queryClient = new QueryClient({
    logger: { log: () => null, warn: () => null, error: () => null },
  });
  await act(async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <KibanaContextProvider services={services(canReadProposals)}>
          <I18nProvider>
            <EuiProvider>
              <Router history={history}>
                <TrailsPage renderFlyout={renderFlyout} />
              </Router>
            </EuiProvider>
          </I18nProvider>
        </KibanaContextProvider>
      </QueryClientProvider>
    );
  });
  return { history };
};

const httpError = () =>
  Object.assign(new Error('boom'), { request: {}, response: { status: 400 } });

beforeEach(() => {
  jest.clearAllMocks();
  responses = defaultResponses;
  get = jest.fn((url: string, { query }: { query: ListQuery }) =>
    Promise.resolve(url === ALERTZERO_TRAILS_SUMMARY_URL ? summary : responses(query))
  );
});

// A test may end with requests in flight: let them settle inside `act`, not after the test.
afterEach(async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

describe('trails_page', () => {
  const panel = (group: TrailRunGroup) => screen.getByTestId(`trailRunsPanel-${group}`);
  const waitForRows = async () => {
    await screen.findByTestId('trailRunsGrid-true_positive');
    await screen.findByTestId('trailRunsGrid-false_positive');
  };

  const waitUntilLoaded = () =>
    waitFor(() => {
      expect(screen.queryByTestId('trailRunsGridLoading-true_positive')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailRunsGridLoading-false_positive')).not.toBeInTheDocument();
    });

  it('renders the title, the tiles and the three panels in order', async () => {
    await renderPage();

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Trails');
    expect(screen.getByTestId('trailRangeSelector')).toBeVisible();
    await waitForRows();
    expect(
      screen.getAllByRole('heading', { level: 3 }).map(({ textContent }) => textContent)
    ).toEqual(['True positive', 'False positive', 'Other']);
    const [tiles, ...panels] = [
      screen.getByTestId('trailRangePanel'),
      panel('true_positive'),
      panel('false_positive'),
      panel('other'),
    ];
    panels.reduce((previous, current) => {
      expect(previous.compareDocumentPosition(current)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      return current;
    }, tiles);
  });

  it('loads the first page of the true positive and false positive panels, and not the Other panel', async () => {
    await renderPage();
    await waitForRows();

    expect(listQueries()).toEqual([
      { range: '24h', page: 1, perPage: 20, verdict: 'true_positive' },
      { range: '24h', page: 1, perPage: 20, verdict: 'false_positive' },
    ]);
    expect(panel('other')).toHaveTextContent('Other');
    expect(screen.queryByTestId('trailRunsGrid-other')).not.toBeInTheDocument();
  });

  it('shows the run count of every panel in its title, the collapsed Other panel too', async () => {
    await renderPage();
    await waitForRows();

    expect(screen.getByTestId('trailRunsCount-true_positive')).toHaveTextContent('45 runs');
    expect(screen.getByTestId('trailRunsCount-false_positive')).toHaveTextContent('25 runs');
    expect(screen.getByTestId('trailRunsCount-other')).toHaveTextContent('3 runs');
  });

  it('explains the rows once, above the panels', async () => {
    await renderPage();
    await waitForRows();

    expect(screen.getAllByTestId('trailsListCaption')).toHaveLength(1);
    expect(screen.getByTestId('trailsListCaption')).toHaveTextContent(
      'Each row is one triage run: a sweep triages the pending alerts of a rule in one batch. A run appears in every panel that holds some of its alerts.'
    );
  });

  it('renders the panels when the capability is present', async () => {
    await renderPage('/trails', undefined, true);

    expect(screen.queryByTestId('trailsProposalsPrivilegesGate')).not.toBeInTheDocument();
    expect(screen.getByTestId('trailRangePanel')).toBeVisible();
    expect(panel('true_positive')).toBeVisible();
    await waitForRows();
  });

  it('renders the missing privilege prompt and makes no requests when the proposals capability is missing', async () => {
    const renderFlyout = jest.fn(() => <div data-test-subj="flyout" />);
    await renderPage('/trails?trail=exec-1', renderFlyout, false);

    expect(screen.getByTestId('trailsProposalsPrivilegesGate')).toHaveTextContent(
      'Proposed Actions Read privilege'
    );
    expect(screen.queryByTestId('trailRangePanel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('trailRunsPanel-true_positive')).not.toBeInTheDocument();
    expect(renderFlyout).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });

  it('shows the failure of a list in its panel and still renders the tiles and the other panels', async () => {
    responses = (query) =>
      query.verdict === 'false_positive' ? Promise.reject(httpError()) : defaultResponses(query);
    await renderPage();

    expect(await screen.findByTestId('trailRunsError-false_positive')).toBeVisible();
    expect(await screen.findByTestId('trailRunsGrid-true_positive')).toBeVisible();
    expect(screen.queryByTestId('trailRunsError-true_positive')).not.toBeInTheDocument();
    expect(screen.getByTestId('trailRangeSelector')).toBeVisible();
    expect(await screen.findByTestId('trailSummaryTile-truePositive')).toBeVisible();
  });

  it('reads the range and the page of each panel from the URL', async () => {
    await renderPage('/trails?range=7d&tpPage=3&fpPage=2&otherPage=4');
    await waitForRows();

    expect(listQueries()).toEqual([
      { range: '7d', page: 3, perPage: 20, verdict: 'true_positive' },
      { range: '7d', page: 2, perPage: 20, verdict: 'false_positive' },
    ]);
    expect(get).toHaveBeenCalledWith(ALERTZERO_TRAILS_SUMMARY_URL, {
      version: '1',
      query: { range: '7d' },
    });
  });

  it('loads the Other panel on its own page when it is expanded', async () => {
    await renderPage('/trails?range=7d&otherPage=2');
    await waitForRows();

    fireEvent.click(within(panel('other')).getByRole('button', { name: /Other/ }));

    expect(await screen.findByTestId('trailRunsGrid-other')).toBeInTheDocument();
    expect(listQueries().at(-1)).toEqual({
      range: '7d',
      page: 2,
      perPage: 20,
      verdict: 'other',
    });
  });

  it('changing the range resets the page of every panel to 1', async () => {
    const { history } = await renderPage('/trails?range=7d&tpPage=3&fpPage=2&otherPage=4');
    await waitForRows();

    fireEvent.click(screen.getByRole('button', { name: 'Last 30 days' }));

    const params = new URLSearchParams(history.location.search);
    expect(history.location.pathname).toBe('/trails');
    expect(params.get('range')).toBe('30d');
    expect(params.has('tpPage')).toBe(false);
    expect(params.has('fpPage')).toBe(false);
    expect(params.has('otherPage')).toBe(false);
    await waitFor(() =>
      expect(listQueries()).toContainEqual({
        range: '30d',
        page: 1,
        perPage: 20,
        verdict: 'true_positive',
      })
    );
    expect(listQueries()).toContainEqual({
      range: '30d',
      page: 1,
      perPage: 20,
      verdict: 'false_positive',
    });
  });

  it('ignores the legacy page param and still opens the trail of such a URL', async () => {
    const renderFlyout = jest.fn(() => <div data-test-subj="flyout" />);
    await renderPage('/trails?range=7d&page=3&trail=exec-1', renderFlyout);
    await waitForRows();

    expect(listQueries()).toEqual([
      { range: '7d', page: 1, perPage: 20, verdict: 'true_positive' },
      { range: '7d', page: 1, perPage: 20, verdict: 'false_positive' },
    ]);
    expect(screen.getByTestId('flyout')).toBeInTheDocument();
    expect(renderFlyout).toHaveBeenCalledWith(
      expect.objectContaining({ batchExecutionId: 'exec-1' })
    );
  });

  it('keeps the pages of the other panels when the user pages one panel', async () => {
    const { history } = await renderPage('/trails?range=7d&fpPage=2&otherPage=4');
    await waitForRows();

    fireEvent.click(within(panel('true_positive')).getByTestId('pagination-button-1'));

    expect(history.location.search).toBe('?range=7d&tpPage=2&fpPage=2&otherPage=4');
    await waitUntilLoaded();
  });

  it('pages each panel through its own URL param', async () => {
    const { history } = await renderPage('/trails');
    await waitForRows();

    fireEvent.click(within(panel('false_positive')).getByTestId('pagination-button-1'));

    expect(history.location.search).toBe('?fpPage=2');
    await waitFor(() =>
      expect(listQueries()).toContainEqual({
        range: '24h',
        page: 2,
        perPage: 20,
        verdict: 'false_positive',
      })
    );
    expect(listQueries().filter(({ verdict }) => verdict === 'true_positive')).toHaveLength(1);
  });

  it('pages the Other panel through otherPage, keeping the other pages', async () => {
    responses = (query) => ({ ...defaultResponses(query), total: 45 });
    const { history } = await renderPage('/trails?tpPage=2');
    await waitForRows();
    fireEvent.click(within(panel('other')).getByRole('button', { name: /Other/ }));
    await screen.findByTestId('trailRunsGrid-other');

    fireEvent.click(within(panel('other')).getByTestId('pagination-button-1'));

    expect(history.location.search).toBe('?tpPage=2&otherPage=2');
    await waitUntilLoaded();
    await waitFor(() =>
      expect(screen.queryByTestId('trailRunsGridLoading-other')).not.toBeInTheDocument()
    );
  });

  describe('a page beyond the last page of a panel (a stale URL)', () => {
    const pagesOf = (total: number) => (query: ListQuery) => {
      const base = defaultResponses(query);
      const lastPage = Math.ceil(total / query.perPage);
      return {
        ...base,
        total,
        items: query.page > lastPage ? [] : base.items,
      };
    };

    it('moves each stale panel to its last page, replacing the stale URL', async () => {
      responses = (query) =>
        query.verdict === 'true_positive' ? pagesOf(45)(query) : pagesOf(25)(query);
      const { history } = await renderPage('/trails?tpPage=9&fpPage=9');
      const lengthBefore = history.length;

      await waitFor(() => expect(history.location.search).toBe('?tpPage=3&fpPage=2'));
      await waitForRows();
      expect(history.length).toBe(lengthBefore);
      expect(history.action).toBe('REPLACE');
      expect(screen.queryByTestId('trailRunsError-true_positive')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailRunsEmpty-true_positive')).not.toBeInTheDocument();
    });

    it('does not trap Back: the stale page is not left in the history', async () => {
      responses = pagesOf(45);
      const { history } = await renderPage('/trails?tpPage=9');

      await waitFor(() => expect(history.location.search).toBe('?tpPage=3'));
      await waitForRows();

      expect(history.index).toBe(0);
    });

    it('shows the empty state of a group without runs and leaves the URL as it is', async () => {
      responses = (query) => ({ ...defaultResponses(query), items: [], total: 0 });
      const { history } = await renderPage('/trails?tpPage=9');

      expect(await screen.findByTestId('trailRunsEmpty-true_positive')).toBeVisible();
      expect(history.location.search).toBe('?tpPage=9');
    });
  });

  describe('while a panel holds the previous range', () => {
    it('shows the loading cue over the previous rows after a range switch', async () => {
      await renderPage('/trails');
      await waitForRows();
      expect(screen.queryByTestId('trailRunsGridLoading-true_positive')).not.toBeInTheDocument();

      responses = () => new Promise(() => {});
      fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));

      expect(await screen.findByTestId('trailRunsGridLoading-true_positive')).toBeVisible();
      expect(screen.getByTestId('trailRunsGridLoading-false_positive')).toBeVisible();
      // The previous rows stay on screen under the loading cue.
      expect(screen.getByTestId('trailRunOpen-exec-1')).toBeVisible();
    });

    it('shows no loading cue once the new range has arrived', async () => {
      await renderPage('/trails?range=7d');
      await waitForRows();

      expect(screen.queryByTestId('trailRunsGridLoading-true_positive')).not.toBeInTheDocument();
    });
  });

  describe('the note of a range with more runs than the scan reads', () => {
    it('is shown once above the panels, not in each', async () => {
      responses = (query) => ({ ...defaultResponses(query), truncated: true });
      await renderPage();
      await waitForRows();

      expect(screen.getAllByTestId('trailRunsTruncatedNote')).toHaveLength(1);
      expect(screen.getByTestId('trailRunsTruncatedNote')).toHaveTextContent(
        `the panels list the newest ${MAX_TRAIL_VERDICT_SCAN} runs of the range`
      );
      const [note, firstPanel] = [
        screen.getByTestId('trailRunsTruncatedNote'),
        panel('true_positive'),
      ];
      expect(note.compareDocumentPosition(firstPanel)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('is not shown for a range the scan covers', async () => {
      await renderPage();
      await waitForRows();

      expect(screen.queryByTestId('trailRunsTruncatedNote')).not.toBeInTheDocument();
    });
  });

  it('keeps an open trail when the range changes', async () => {
    const { history } = await renderPage('/trails?trail=exec-1&tpPage=2');
    await waitForRows();

    fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));

    expect(history.location.search).toBe('?range=7d&trail=exec-1');
    await waitUntilLoaded();
  });

  it('gives each run link the trail href with the pages of every panel', async () => {
    await renderPage('/trails?range=7d&tpPage=2&fpPage=2');
    await waitForRows();

    const href = screen.getByTestId('trailRunOpen-exec-1').getAttribute('href') ?? '';
    const params = new URLSearchParams(href.slice(href.indexOf('?')));
    expect(Object.fromEntries(params)).toEqual({
      range: '7d',
      tpPage: '2',
      fpPage: '2',
      trail: 'exec-1',
    });
  });

  it('puts the selected batch execution id in the URL and drops a previous alert', async () => {
    const { history } = await renderPage('/trails?alert=alert-1');

    fireEvent.click(await screen.findByTestId('trailRunOpen-exec-1'));

    expect(history.location.search).toBe('?trail=exec-1');
  });

  it('opens the trail from the row icon of any panel', async () => {
    const { history } = await renderPage('/trails');
    await waitForRows();

    fireEvent.click(within(panel('false_positive')).getByTestId('trailRunOpenTrail-exec-2'));

    expect(history.location.search).toBe('?trail=exec-2');
  });

  it('opens the same trail from a run that is in two panels', async () => {
    responses = (query) => ({
      ...defaultResponses(query),
      items: [run('exec-1', 'Suspicious Login')],
    });
    const { history } = await renderPage('/trails');
    await waitForRows();

    fireEvent.click(within(panel('true_positive')).getByTestId('trailRunOpen-exec-1'));
    const fromTruePositive = history.location.search;
    act(() => history.push('/trails'));
    fireEvent.click(within(panel('false_positive')).getByTestId('trailRunOpen-exec-1'));

    expect(fromTruePositive).toBe('?trail=exec-1');
    expect(history.location.search).toBe(fromTruePositive);
  });

  it('renders no flyout without trail or alert in the URL', async () => {
    const renderFlyout = jest.fn(() => <div data-test-subj="flyout" />);
    await renderPage('/trails', renderFlyout);

    expect(renderFlyout).not.toHaveBeenCalled();
    expect(screen.queryByTestId('flyout')).not.toBeInTheDocument();
  });

  it('renders the flyout for the trail or alert in the URL', async () => {
    const renderFlyout = jest.fn(() => <div data-test-subj="flyout" />);
    await renderPage('/trails?trail=exec-1&alert=alert-9', renderFlyout);

    expect(screen.getByTestId('flyout')).toBeInTheDocument();
    expect(renderFlyout).toHaveBeenCalledWith(
      expect.objectContaining({ batchExecutionId: 'exec-1', alertId: 'alert-9' })
    );
  });

  it('renders the flyout for an alert alone', async () => {
    const renderFlyout = jest.fn(() => <div data-test-subj="flyout" />);
    await renderPage('/trails?alert=alert-9', renderFlyout);

    expect(renderFlyout).toHaveBeenCalledWith(
      expect.objectContaining({ batchExecutionId: undefined, alertId: 'alert-9' })
    );
  });

  it('trails_page renders TrailFlyout when the URL has trail or alert', async () => {
    const { history } = await renderPage('/trails?trail=exec-1&alert=alert-9');

    const flyout = screen.getByTestId('trailFlyoutStub');
    expect(flyout).toHaveAttribute('data-trail', 'exec-1');
    expect(flyout).toHaveAttribute('data-alert', 'alert-9');

    fireEvent.click(screen.getByTestId('trailFlyoutStubClose'));
    expect(history.location.search).toBe('');
    expect(screen.queryByTestId('trailFlyoutStub')).not.toBeInTheDocument();
  });

  it('renders TrailFlyout for an alert alone and not without trail or alert', async () => {
    const first = await renderPage('/trails?alert=alert-9');
    expect(screen.getByTestId('trailFlyoutStub')).toHaveAttribute('data-alert', 'alert-9');
    act(() => first.history.push('/trails'));
    expect(screen.queryByTestId('trailFlyoutStub')).not.toBeInTheDocument();
  });

  describe('the flyout view', () => {
    it('opens on the summary and gives the flyout the view of the URL', async () => {
      await renderPage('/trails?trail=exec-1');
      expect(screen.getByTestId('trailFlyoutStub')).toHaveAttribute('data-view', 'summary');
    });

    it('opens the graph for view=graph and falls back to the summary for view=bogus', async () => {
      const first = await renderPage('/trails?trail=exec-1&view=graph');
      expect(screen.getByTestId('trailFlyoutStub')).toHaveAttribute('data-view', 'graph');
      act(() => first.history.push('/trails?trail=exec-1&view=bogus'));
      expect(screen.getByTestId('trailFlyoutStub')).toHaveAttribute('data-view', 'summary');
    });

    it('passes view and onViewChange to an injected renderFlyout', async () => {
      const renderFlyout = jest.fn(({ onViewChange }: { onViewChange: (v: 'graph') => void }) => (
        <button data-test-subj="flyout" onClick={() => onViewChange('graph')} />
      ));
      const { history } = await renderPage('/trails?trail=exec-1', renderFlyout);

      expect(renderFlyout).toHaveBeenCalledWith(
        expect.objectContaining({ view: 'summary', onViewChange: expect.any(Function) })
      );
      fireEvent.click(screen.getByTestId('flyout'));
      expect(history.location.search).toBe('?trail=exec-1&view=graph');
    });

    it('pushes view=graph to the URL when the tab changes, keeping the rest of the state', async () => {
      const { history } = await renderPage('/trails?range=7d&tpPage=2&trail=exec-1&alert=alert-9');
      const lengthBefore = history.length;

      fireEvent.click(screen.getByTestId('trailFlyoutStubGraph'));

      expect(history.location.search).toBe(
        '?range=7d&tpPage=2&trail=exec-1&alert=alert-9&view=graph'
      );
      expect(history.length).toBe(lengthBefore + 1);
      expect(screen.getByTestId('trailFlyoutStub')).toHaveAttribute('data-view', 'graph');
    });

    it('drops view=graph from the URL when the summary tab is chosen', async () => {
      const { history } = await renderPage('/trails?trail=exec-1&view=graph');

      fireEvent.click(screen.getByTestId('trailFlyoutStubSummary'));

      expect(history.location.search).toBe('?trail=exec-1');
    });

    it('drops view when the flyout closes', async () => {
      const { history } = await renderPage('/trails?range=7d&trail=exec-1&view=graph');

      fireEvent.click(screen.getByTestId('trailFlyoutStubClose'));

      expect(history.location.search).toBe('?range=7d');
    });

    it('opens a trail on the summary when the URL held a view=graph with no trail open', async () => {
      const { history } = await renderPage('/trails?view=graph');

      fireEvent.click(await screen.findByTestId('trailRunOpen-exec-1'));

      expect(history.location.search).toBe('?trail=exec-1');
      expect(screen.getByTestId('trailFlyoutStub')).toHaveAttribute('data-view', 'summary');
    });

    it('keeps the chosen view when another trail is opened from the list', async () => {
      const { history } = await renderPage('/trails?trail=exec-0&view=graph');

      fireEvent.click(await screen.findByTestId('trailRunOpen-exec-1'));

      expect(history.location.search).toBe('?trail=exec-1&view=graph');
    });
  });

  it('keeps an injected renderFlyout in place of TrailFlyout', async () => {
    await renderPage('/trails?trail=exec-1', () => <div data-test-subj="flyout" />);

    expect(screen.getByTestId('flyout')).toBeInTheDocument();
    expect(screen.queryByTestId('trailFlyoutStub')).not.toBeInTheDocument();
  });

  it('clears trail and alert from the URL when the flyout closes', async () => {
    const renderFlyout = ({ onClose }: { onClose: () => void }) => (
      <button data-test-subj="closeFlyout" onClick={onClose}>
        close
      </button>
    );
    const { history } = await renderPage(
      '/trails?range=7d&tpPage=2&trail=exec-1&alert=alert-9',
      renderFlyout
    );

    fireEvent.click(within(document.body).getByTestId('closeFlyout'));

    expect(history.location.search).toBe('?range=7d&tpPage=2');
    expect(screen.queryByTestId('closeFlyout')).not.toBeInTheDocument();
  });

  describe('the pinned alert', () => {
    const flyout = () => screen.getByTestId('trailFlyoutStub');

    it('pins the alert of an alert trail by default, and lets pin override it', async () => {
      const first = await renderPage('/trails?alert=alert-1');
      expect(flyout()).toHaveAttribute('data-pin', 'alert-1');
      act(() => first.history.push('/trails?alert=alert-1&pin=alert-2'));
      expect(flyout()).toHaveAttribute('data-pin', 'alert-2');
    });

    it('is not pinned on a run trail without pin', async () => {
      await renderPage('/trails?trail=exec-1');
      expect(flyout()).not.toHaveAttribute('data-pin');
      expect(flyout()).toHaveAttribute('data-only', 'false');
    });

    it('reads pin and only of a run trail, and drops them without an open trail', async () => {
      const first = await renderPage('/trails?trail=exec-1&pin=alert-2&only=1');
      expect(flyout()).toHaveAttribute('data-pin', 'alert-2');
      expect(flyout()).toHaveAttribute('data-only', 'true');
      act(() => first.history.push('/trails?pin=alert-2&only=1'));
      expect(screen.queryByTestId('trailFlyoutStub')).not.toBeInTheDocument();
    });

    it('pushes pin to the URL of a run trail, keeping the rest, and Back and Forward step through it', async () => {
      const { history } = await renderPage('/trails?range=7d&tpPage=2&trail=exec-1&view=graph');
      const lengthBefore = history.length;

      fireEvent.click(screen.getByTestId('trailFlyoutStubPin'));

      expect(history.location.search).toBe(
        '?range=7d&tpPage=2&trail=exec-1&pin=pinned-2&view=graph'
      );
      expect(history.length).toBe(lengthBefore + 1);
      expect(flyout()).toHaveAttribute('data-pin', 'pinned-2');

      act(() => history.goBack());
      expect(flyout()).not.toHaveAttribute('data-pin');
      expect(history.location.search).toBe('?range=7d&tpPage=2&trail=exec-1&view=graph');

      act(() => history.goForward());
      expect(flyout()).toHaveAttribute('data-pin', 'pinned-2');
    });

    it('pins from an alert trail by switching to the run it resolved to', async () => {
      const { history } = await renderPage('/trails?alert=alert-1&view=graph');

      fireEvent.click(screen.getByTestId('trailFlyoutStubPin'));

      expect(history.location.search).toBe('?trail=resolved-batch&pin=pinned-2&view=graph');
      expect(flyout()).toHaveAttribute('data-trail', 'resolved-batch');
      expect(flyout()).not.toHaveAttribute('data-alert');
      expect(flyout()).toHaveAttribute('data-pin', 'pinned-2');
    });

    it('unpins an alert trail by opening the run it resolved to, keeping view, range and page', async () => {
      const { history } = await renderPage(
        '/trails?range=7d&tpPage=2&alert=alert-1&only=1&view=graph'
      );
      const lengthBefore = history.length;

      fireEvent.click(screen.getByTestId('trailFlyoutStubUnpin'));

      expect(history.location.search).toBe('?range=7d&tpPage=2&trail=resolved-batch&view=graph');
      expect(history.length).toBe(lengthBefore + 1);
      expect(flyout()).not.toHaveAttribute('data-pin');
      expect(flyout()).toHaveAttribute('data-only', 'false');

      act(() => history.goBack());
      expect(flyout()).toHaveAttribute('data-pin', 'alert-1');
      expect(flyout()).toHaveAttribute('data-only', 'true');
    });

    it('unpins a run trail by removing pin and only', async () => {
      const { history } = await renderPage('/trails?trail=exec-1&pin=alert-2&only=1&view=graph');

      fireEvent.click(screen.getByTestId('trailFlyoutStubUnpin'));

      expect(history.location.search).toBe('?trail=exec-1&view=graph');
    });

    it('turns only on and off in the URL', async () => {
      const { history } = await renderPage('/trails?trail=exec-1&pin=alert-2');
      const lengthBefore = history.length;

      fireEvent.click(screen.getByTestId('trailFlyoutStubOnly'));
      expect(history.location.search).toBe('?trail=exec-1&pin=alert-2&only=1');
      expect(history.length).toBe(lengthBefore + 1);
      expect(flyout()).toHaveAttribute('data-only', 'true');

      fireEvent.click(screen.getByTestId('trailFlyoutStubOnly'));
      expect(history.location.search).toBe('?trail=exec-1&pin=alert-2');
    });

    it('drops pin and only when another trail is opened from the list or the flyout closes', async () => {
      const first = await renderPage('/trails?trail=exec-0&pin=alert-2&only=1&view=graph');
      fireEvent.click(await screen.findByTestId('trailRunOpen-exec-1'));
      expect(first.history.location.search).toBe('?trail=exec-1&view=graph');

      act(() => first.history.push('/trails?trail=exec-0&pin=alert-2&only=1'));
      fireEvent.click(screen.getByTestId('trailFlyoutStubClose'));
      expect(first.history.location.search).toBe('');
    });

    it('passes the pin to an injected renderFlyout', async () => {
      const renderFlyout = jest.fn(() => <div data-test-subj="flyout" />);
      await renderPage('/trails?trail=exec-1&pin=alert-2&only=1', renderFlyout);

      expect(renderFlyout).toHaveBeenCalledWith(
        expect.objectContaining({
          pinnedAlertId: 'alert-2',
          onlyPath: true,
          onPinChange: expect.any(Function),
          onOnlyPathChange: expect.any(Function),
        })
      );
    });
  });

  describe('a trail opened from a proposal', () => {
    const flyout = () => screen.getByTestId('trailFlyoutStub');
    const FROM_PROPOSAL = '/trails?alert=alert-1&proposal=prop-1&view=graph';

    it('gives the flyout the proposal and pins nothing: the alert is only the lookup key', async () => {
      await renderPage(FROM_PROPOSAL);

      expect(flyout()).toHaveAttribute('data-alert', 'alert-1');
      expect(flyout()).toHaveAttribute('data-proposal', 'prop-1');
      expect(flyout()).not.toHaveAttribute('data-pin');
      expect(flyout()).toHaveAttribute('data-only', 'false');
    });

    it('still pins an explicit pin', async () => {
      await renderPage('/trails?alert=alert-1&proposal=prop-1&pin=alert-2');

      expect(flyout()).toHaveAttribute('data-pin', 'alert-2');
    });

    it('drops a proposal without an open trail', async () => {
      await renderPage('/trails?proposal=prop-1');

      expect(screen.queryByTestId('trailFlyoutStub')).not.toBeInTheDocument();
    });

    it('keeps the proposal when the view changes', async () => {
      const { history } = await renderPage(FROM_PROPOSAL);

      fireEvent.click(screen.getByTestId('trailFlyoutStubSummary'));

      expect(history.location.search).toBe('?alert=alert-1&proposal=prop-1');
      expect(flyout()).toHaveAttribute('data-proposal', 'prop-1');
    });

    it('pins from a row by switching to the run it resolved to, leaving the alert and the proposal', async () => {
      const { history } = await renderPage(FROM_PROPOSAL);

      fireEvent.click(screen.getByTestId('trailFlyoutStubPin'));

      expect(history.location.search).toBe('?trail=resolved-batch&pin=pinned-2&view=graph');
      expect(flyout()).not.toHaveAttribute('data-alert');
      expect(flyout()).not.toHaveAttribute('data-proposal');
      expect(flyout()).toHaveAttribute('data-pin', 'pinned-2');
    });

    it('drops the proposal when another trail is opened from the list or the flyout closes', async () => {
      const first = await renderPage(FROM_PROPOSAL);
      fireEvent.click(await screen.findByTestId('trailRunOpen-exec-1'));
      expect(first.history.location.search).toBe('?trail=exec-1&view=graph');

      act(() => first.history.push(FROM_PROPOSAL));
      fireEvent.click(screen.getByTestId('trailFlyoutStubClose'));
      expect(first.history.location.search).toBe('');
    });

    it('passes the proposal to an injected renderFlyout', async () => {
      const renderFlyout = jest.fn(() => <div data-test-subj="flyout" />);
      await renderPage(FROM_PROPOSAL, renderFlyout);

      expect(renderFlyout).toHaveBeenCalledWith(
        expect.objectContaining({ openedFromProposalId: 'prop-1', pinnedAlertId: undefined })
      );
    });

    it('is pinned as before when the alert is opened without a proposal', async () => {
      await renderPage('/trails?alert=alert-1&view=graph');

      expect(flyout()).toHaveAttribute('data-pin', 'alert-1');
      expect(flyout()).not.toHaveAttribute('data-proposal');
    });
  });
});
