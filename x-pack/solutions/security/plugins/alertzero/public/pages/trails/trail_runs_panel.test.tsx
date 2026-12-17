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
import { ALERTZERO_TRAILS_URL } from '@kbn/alertzero-common';
import type { TrailListItem, TrailListResponse, TrailRange } from '@kbn/alertzero-common';
import { queryKeys } from '../../query_keys';
import { useTrailLinks } from './graph/use_trail_links';
import { TrailRunsPanel } from './trail_runs_panel';

jest.mock('./graph/use_trail_links');

const mockUseTrailLinks = useTrailLinks as jest.Mock;

const item = (overrides: Partial<TrailListItem> = {}): TrailListItem => ({
  batchExecutionId: 'exec-1',
  workflowId: 'system-security-floor-alert-triage-batch',
  ruleId: 'rule-1',
  startedAt: '2026-11-20T10:00:00.000Z',
  status: 'completed',
  ruleName: 'Suspicious Login',
  verdictCounts: { true_positive: 2, false_positive: 9, inconclusive: 1 },
  ...overrides,
});

const response = (
  items: TrailListItem[],
  overrides: Partial<TrailListResponse> = {}
): TrailListResponse => ({
  items,
  total: items.length,
  page: 1,
  perPage: 20,
  verdictTotals: { true_positive: 3, false_positive: 2, other: 1 },
  ...overrides,
});

const httpError = () =>
  Object.assign(new Error('boom'), { request: {}, response: { status: 400 } });

interface Query {
  range: TrailRange;
  page: number;
  perPage: number;
  verdict?: string;
}

let get: jest.Mock;

const queries = (): Query[] => get.mock.calls.map(([, { query }]) => query);

const renderPanel = (
  props: Partial<React.ComponentProps<typeof TrailRunsPanel>> = {},
  queryClient = new QueryClient({
    logger: { log: () => null, warn: () => null, error: () => null },
  })
) => {
  const onPageChange = jest.fn();
  const onOpenTrail = jest.fn();
  const ui = (override: Partial<React.ComponentProps<typeof TrailRunsPanel>> = {}) => (
    <QueryClientProvider client={queryClient}>
      <KibanaContextProvider services={{ http: { get }, uiSettings: { get: () => 'UTC' } }}>
        <I18nProvider>
          <EuiProvider>
            <TrailRunsPanel
              group="true_positive"
              range="24h"
              page={1}
              onPageChange={onPageChange}
              onOpenTrail={onOpenTrail}
              getTrailHref={(id) => `/app/alertzero/trails?trail=${id}`}
              {...props}
              {...override}
            />
          </EuiProvider>
        </I18nProvider>
      </KibanaContextProvider>
    </QueryClientProvider>
  );
  const utils = render(ui());
  return {
    ...utils,
    queryClient,
    onPageChange,
    onOpenTrail,
    rerenderPanel: (override: Partial<React.ComponentProps<typeof TrailRunsPanel>>) =>
      utils.rerender(ui(override)),
  };
};

beforeEach(() => {
  jest.clearAllMocks();
  get = jest.fn().mockResolvedValue(response([item()]));
  mockUseTrailLinks.mockReturnValue({
    getRuleHref: (ruleId?: string) => (ruleId ? `/app/rule/${ruleId}` : undefined),
    getRunHref: (workflowId: string, executionId: string) => `/app/wf/${workflowId}/${executionId}`,
  });
});

// A test may end with a request in flight: let it settle inside `act`, not after the test.
afterEach(async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

describe('trail_runs_panel', () => {
  describe('the title and its run count', () => {
    it.each([
      ['true_positive', 'True positive', '3 runs'],
      ['false_positive', 'False positive', '2 runs'],
      ['other', 'Other', '1 run'],
    ] as const)('shows the %s panel with the runs of its group', async (group, title, count) => {
      renderPanel({ group, isInitiallyOpen: true });

      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
      expect(await screen.findByTestId(`trailRunsCount-${group}`)).toHaveTextContent(count);
    });

    it('shows a spinner for the count until any list has loaded', async () => {
      get.mockReturnValue(new Promise(() => {}));
      renderPanel();

      expect(screen.queryByTestId('trailRunsCount-true_positive')).not.toBeInTheDocument();
      expect(screen.getByRole('progressbar', { name: 'Loading the number of runs' })).toBeVisible();
    });

    it('shows the count of a collapsed panel that has made no request of its own', async () => {
      const queryClient = new QueryClient({
        logger: { log: () => null, warn: () => null, error: () => null },
      });
      // The True positive panel's list of this range carries the totals of all three groups.
      queryClient.setQueryData(queryKeys.trails.list('24h', 1, 20, 'true_positive'), response([]));
      renderPanel({ group: 'other' }, queryClient);

      expect(screen.getByTestId('trailRunsCount-other')).toHaveTextContent('1 run');
      expect(get).not.toHaveBeenCalled();
    });

    it('does not show the count of another range', () => {
      const queryClient = new QueryClient({
        logger: { log: () => null, warn: () => null, error: () => null },
      });
      queryClient.setQueryData(queryKeys.trails.list('7d', 1, 20, 'true_positive'), response([]));
      renderPanel({ group: 'other', range: '24h' }, queryClient);

      expect(screen.queryByTestId('trailRunsCount-other')).not.toBeInTheDocument();
    });

    it('hides the count when the list failed and no totals are known', async () => {
      get.mockRejectedValue(httpError());
      renderPanel();

      await screen.findByTestId('trailRunsError-true_positive');
      expect(screen.queryByTestId('trailRunsCount-true_positive')).not.toBeInTheDocument();
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    });
  });

  describe('the request', () => {
    it('asks for the runs of its group, the page of its props and 20 runs', async () => {
      renderPanel({ group: 'false_positive', range: '7d', page: 3 });

      await screen.findByTestId('trailRunsGrid-false_positive');
      expect(get).toHaveBeenCalledWith(ALERTZERO_TRAILS_URL, {
        version: '1',
        query: { range: '7d', page: 3, perPage: 20, verdict: 'false_positive' },
      });
      expect(get).toHaveBeenCalledTimes(1);
    });

    it('loads the true positive and false positive panels even when they start collapsed', async () => {
      renderPanel({ group: 'true_positive', isInitiallyOpen: false });
      renderPanel({ group: 'false_positive', isInitiallyOpen: false });

      await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
      expect(queries().map(({ verdict }) => verdict)).toEqual(['true_positive', 'false_positive']);
    });
  });

  describe('the Other panel is lazy', () => {
    it('is collapsed by default and makes no request while collapsed', async () => {
      renderPanel({ group: 'other' });

      expect(screen.getByRole('button', { name: /Other/ })).toHaveAttribute(
        'aria-expanded',
        'false'
      );
      // Give a request the time it would take to leave.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(get).not.toHaveBeenCalled();
      expect(screen.queryByTestId('trailRunsGrid-other')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailRunsLoading-other')).not.toBeInTheDocument();
    });

    it('loads its runs when expanded', async () => {
      renderPanel({ group: 'other' });

      fireEvent.click(screen.getByRole('button', { name: /Other/ }));

      expect(await screen.findByTestId('trailRunsGrid-other')).toBeInTheDocument();
      expect(get).toHaveBeenCalledTimes(1);
      expect(queries()[0]).toEqual({ range: '24h', page: 1, perPage: 20, verdict: 'other' });
      expect(screen.getByRole('button', { name: /Other/ })).toHaveAttribute(
        'aria-expanded',
        'true'
      );
    });

    it('loads on mount when it starts expanded', async () => {
      renderPanel({ group: 'other', isInitiallyOpen: true });

      expect(await screen.findByTestId('trailRunsGrid-other')).toBeInTheDocument();
      expect(get).toHaveBeenCalledTimes(1);
    });

    it('makes no further request when collapsed again', async () => {
      renderPanel({ group: 'other' });
      const trigger = screen.getByRole('button', { name: /Other/ });
      fireEvent.click(trigger);
      await screen.findByTestId('trailRunsGrid-other');

      fireEvent.click(trigger);

      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      expect(get).toHaveBeenCalledTimes(1);
    });
  });

  describe('the rows', () => {
    it('renders each run with the alerts of the group, its verdicts and status', async () => {
      get.mockResolvedValue(
        response([item({ verdictCounts: { true_positive: 4, inconclusive: 2 } })])
      );
      renderPanel();

      expect(await screen.findByTestId('trailRunAlertCount-exec-1')).toHaveTextContent(/^4$/);
      expect(screen.getByText('2 inconclusive')).toBeInTheDocument();
      expect(screen.getByText('Completed')).toBeInTheDocument();
      expect(screen.getByTestId('trailRunRule-exec-1')).toHaveTextContent('Suspicious Login');
    });

    it('counts the alerts of its own group in the Other panel, and shows a dash when unknown', async () => {
      get.mockResolvedValue(
        response([
          item({ batchExecutionId: 'a', verdictCounts: { inconclusive: 2, no_verdict: 3 } }),
          item({ batchExecutionId: 'b', status: 'failed', verdictCounts: undefined }),
        ])
      );
      renderPanel({ group: 'other', isInitiallyOpen: true });

      expect(await screen.findByTestId('trailRunAlertCount-a')).toHaveTextContent(/^5$/);
      expect(screen.getByTestId('trailRunAlertCount-b')).toHaveTextContent('—');
    });

    it('opens the trail of a run from its date link and from its icon', async () => {
      const { onOpenTrail } = renderPanel();

      fireEvent.click(await screen.findByTestId('trailRunOpen-exec-1'));
      fireEvent.click(screen.getByTestId('trailRunOpenTrail-exec-1'));

      expect(onOpenTrail).toHaveBeenCalledTimes(2);
      expect(onOpenTrail).toHaveBeenNthCalledWith(1, 'exec-1');
      expect(onOpenTrail).toHaveBeenNthCalledWith(2, 'exec-1');
    });

    it('gives the link the trail href', async () => {
      renderPanel();

      expect(await screen.findByTestId('trailRunOpen-exec-1')).toHaveAttribute(
        'href',
        '/app/alertzero/trails?trail=exec-1'
      );
    });

    it('names the grid by its group', async () => {
      renderPanel({ group: 'false_positive' });

      expect(
        await screen.findByRole('grid', { name: /Triage runs with false positive alerts/ })
      ).toBeInTheDocument();
    });
  });

  describe('the states', () => {
    it('shows a loading state until the first response, and no grid', () => {
      get.mockReturnValue(new Promise(() => {}));
      renderPanel();

      expect(screen.getByTestId('trailRunsLoading-true_positive')).toHaveTextContent(
        'Loading trails…'
      );
      expect(screen.queryByTestId('trailRunsGrid-true_positive')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailRunsEmpty-true_positive')).not.toBeInTheDocument();
    });

    it.each([
      ['true_positive', 'No triage runs with true positive alerts in this range.'],
      ['false_positive', 'No triage runs with false positive alerts in this range.'],
      [
        'other',
        'No other triage runs in this range: runs with inconclusive or no-verdict alerts, and runs that failed or are still in progress.',
      ],
    ] as const)('shows the empty message of the %s group', async (group, message) => {
      get.mockResolvedValue(response([], { total: 0 }));
      renderPanel({ group, isInitiallyOpen: true });

      expect(await screen.findByTestId(`trailRunsEmpty-${group}`)).toHaveTextContent(message);
      expect(screen.queryByTestId(`trailRunsGrid-${group}`)).not.toBeInTheDocument();
      expect(screen.queryByTestId(`trailRunsError-${group}`)).not.toBeInTheDocument();
    });

    it('shows an error with a retry, not the empty state, when the request failed', async () => {
      get.mockRejectedValueOnce(httpError());
      renderPanel();

      const error = await screen.findByTestId('trailRunsError-true_positive');
      expect(error).toHaveTextContent("The trails couldn't be loaded");
      expect(screen.queryByTestId('trailRunsEmpty-true_positive')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailRunsGrid-true_positive')).not.toBeInTheDocument();

      fireEvent.click(within(error).getByTestId('trailRunsRetry-true_positive'));

      expect(await screen.findByTestId('trailRunsGrid-true_positive')).toBeInTheDocument();
      expect(get).toHaveBeenCalledTimes(2);
      expect(screen.queryByTestId('trailRunsError-true_positive')).not.toBeInTheDocument();
    });

    it('shows the failure of one panel in that panel only', async () => {
      get.mockImplementation((_url: string, { query }: { query: Query }) =>
        query.verdict === 'false_positive'
          ? Promise.reject(httpError())
          : Promise.resolve(response([item()]))
      );
      renderPanel({ group: 'true_positive' });
      renderPanel({ group: 'false_positive' });

      expect(await screen.findByTestId('trailRunsError-false_positive')).toBeInTheDocument();
      expect(await screen.findByTestId('trailRunsGrid-true_positive')).toBeInTheDocument();
      expect(screen.queryByTestId('trailRunsError-true_positive')).not.toBeInTheDocument();
    });
  });

  describe('pagination', () => {
    const twoPages = () =>
      get.mockImplementation((_url: string, { query }: { query: Query }) =>
        Promise.resolve(response([item()], { total: 45, page: query.page, perPage: query.perPage }))
      );

    it('shows the page of its props and asks for another through onPageChange', async () => {
      twoPages();
      const { onPageChange } = renderPanel({ page: 2 });

      const grid = await screen.findByTestId('trailRunsGrid-true_positive');
      expect(within(grid).getByRole('grid')).toHaveAttribute(
        'aria-label',
        expect.stringContaining('Page 2 of 3')
      );

      fireEvent.click(screen.getByTestId('pagination-button-2'));

      expect(onPageChange).toHaveBeenCalledWith(3);
    });

    it('offers 10, 20 and 50 runs per page, starting at 20', async () => {
      twoPages();
      renderPanel();
      await screen.findByTestId('trailRunsGrid-true_positive');

      fireEvent.click(screen.getByTestId('tablePaginationPopoverButton'));

      expect(screen.getByTestId('tablePaginationPopoverButton')).toHaveTextContent(
        'Rows per page: 20'
      );
      expect(
        (await screen.findAllByTestId(/^tablePagination-\d+-rows$/)).map(
          ({ textContent }) => textContent
        )
      ).toEqual(['10 rows', '20 rows', '50 rows']);
    });

    it('asks for the new page size and goes back to the first page', async () => {
      twoPages();
      const { onPageChange } = renderPanel({ page: 3 });
      await screen.findByTestId('trailRunsGrid-true_positive');

      fireEvent.click(screen.getByTestId('tablePaginationPopoverButton'));
      fireEvent.click(await screen.findByTestId('tablePagination-50-rows'));

      expect(onPageChange).toHaveBeenCalledWith(1);
      await waitFor(() =>
        expect(queries().at(-1)).toEqual({
          range: '24h',
          page: 3,
          perPage: 50,
          verdict: 'true_positive',
        })
      );
      await waitFor(() =>
        expect(screen.queryByTestId('trailRunsGridLoading-true_positive')).not.toBeInTheDocument()
      );
    });

    it('does not ask for the first page when it is already there', async () => {
      twoPages();
      const { onPageChange } = renderPanel({ page: 1 });
      await screen.findByTestId('trailRunsGrid-true_positive');

      fireEvent.click(screen.getByTestId('tablePaginationPopoverButton'));
      fireEvent.click(await screen.findByTestId('tablePagination-10-rows'));

      expect(onPageChange).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(screen.queryByTestId('trailRunsGridLoading-true_positive')).not.toBeInTheDocument()
      );
    });
  });

  describe('a page beyond the last page (a stale URL)', () => {
    const beyondTheEnd = (total = 45) =>
      get.mockResolvedValue(response([], { total, page: 9, perPage: 20 }));

    it('moves to the last page, replacing the stale one in the history', async () => {
      beyondTheEnd();
      const { onPageChange } = renderPanel({ page: 9 });

      await waitFor(() => expect(onPageChange).toHaveBeenCalledWith(3, { replace: true }));
      expect(onPageChange).toHaveBeenCalledTimes(1);
    });

    it('shows neither an error nor the empty state while it moves', async () => {
      beyondTheEnd();
      const { onPageChange } = renderPanel({ page: 9 });

      await waitFor(() => expect(onPageChange).toHaveBeenCalled());
      expect(screen.queryByTestId('trailRunsError-true_positive')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailRunsEmpty-true_positive')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailRunsGrid-true_positive')).not.toBeInTheDocument();
    });

    it('moves to the last page of a total that fills the pages exactly', async () => {
      beyondTheEnd(40);
      const { onPageChange } = renderPanel({ page: 9 });

      await waitFor(() => expect(onPageChange).toHaveBeenCalledWith(2, { replace: true }));
    });

    it('shows the empty state, and does not move, when the group has no runs at all', async () => {
      beyondTheEnd(0);
      const { onPageChange } = renderPanel({ page: 9 });

      expect(await screen.findByTestId('trailRunsEmpty-true_positive')).toBeInTheDocument();
      expect(onPageChange).not.toHaveBeenCalled();
    });

    it('does not move a page that is within the pages', async () => {
      const { onPageChange } = renderPanel({ page: 1 });

      await screen.findByTestId('trailRunsGrid-true_positive');
      expect(onPageChange).not.toHaveBeenCalled();
    });
  });

  describe('a range change', () => {
    it('keeps the rows on screen under a loading cue until the new range arrives', async () => {
      const { rerenderPanel } = renderPanel();
      await screen.findByTestId('trailRunsGrid-true_positive');
      expect(screen.queryByTestId('trailRunsGridLoading-true_positive')).not.toBeInTheDocument();

      get.mockReturnValue(new Promise(() => {}));
      rerenderPanel({ range: '7d' });

      expect(await screen.findByTestId('trailRunsGridLoading-true_positive')).toBeInTheDocument();
      expect(screen.getByTestId('trailRunOpen-exec-1')).toBeVisible();
      expect(queries().at(-1)?.range).toBe('7d');
    });

    it('shows the count again only once the new range has its totals', async () => {
      const { rerenderPanel } = renderPanel();
      expect(await screen.findByTestId('trailRunsCount-true_positive')).toHaveTextContent('3 runs');

      get.mockReturnValue(new Promise(() => {}));
      rerenderPanel({ range: '7d' });

      expect(screen.queryByTestId('trailRunsCount-true_positive')).not.toBeInTheDocument();
      expect(screen.getByRole('progressbar', { name: 'Loading the number of runs' })).toBeVisible();
    });
  });
});
