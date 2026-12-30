/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider, useResizeObserver } from '@elastic/eui';
import type { TopPage } from '../../../../../common/types/usage';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import type { ApplicationEntryPagesResponse } from '../../../../../common/types/overview';
import type { PageEntries } from './page_entries';
import { TopPagesPanel } from './top_pages_panel';

// Its own test covers the details; here the table only has to open it for the row's page.
jest.mock('./page_details_flyout', () => ({
  PageDetailsFlyout: ({
    page,
    navigation,
    onFilter,
    onClose,
  }: {
    page: { url: string };
    navigation: { index: number; count: number; onNavigate: (index: number) => void };
    onFilter: (segment?: { dimension: string; value: string }) => void;
    onClose: () => void;
  }) => (
    <div data-test-subj="pageDetailsFlyout">
      <span data-test-subj="flyoutPage">{page.url}</span>
      <span data-test-subj="flyoutPosition">{`${navigation.index + 1}/${navigation.count}`}</span>
      <button
        type="button"
        data-test-subj="flyoutNext"
        onClick={() => navigation.onNavigate(navigation.index + 1)}
      />
      <button type="button" data-test-subj="flyoutFilter" onClick={() => onFilter()} />
      <button
        type="button"
        data-test-subj="flyoutFilterSegment"
        onClick={() => onFilter({ dimension: 'country', value: 'IN' })}
      />
      <button type="button" data-test-subj="flyoutClose" onClick={onClose} />
    </div>
  ),
}));

jest.mock('../../../../hooks/use_kibana_services');
jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  useResizeObserver: jest.fn(),
}));

const NO_SIGNALS = {
  routeChanges: 0,
  apdex: null,
  apdexSamples: 0,
  lcpP75Ms: null,
  inpP75Ms: null,
  clsP75: null,
  lcpSamples: null,
  inpSamples: null,
  clsSamples: null,
  jsErrors: null,
};

/** A page the app reports a route for, with enough measurements of each vital by default. */
const routePage = (overrides: Partial<TopPage> = {}): TopPage => ({
  url: '/products/{slug}',
  pageLoads: 148,
  routeChanges: 60,
  loadTimeP75Ms: 2080,
  apdex: 0.9,
  apdexSamples: 148,
  lcpP75Ms: 2100,
  inpP75Ms: 260,
  clsP75: 0.31,
  lcpSamples: 140,
  inpSamples: 90,
  clsSamples: 140,
  jsErrors: 12,
  ...overrides,
});

const PAGES: TopPage[] = [
  { url: 'https://shop.example.com/', pageLoads: 1533, loadTimeP75Ms: 2412.5, ...NO_SIGNALS },
  {
    url: 'https://shop.example.com/cart?step=2',
    pageLoads: 40,
    loadTimeP75Ms: null,
    ...NO_SIGNALS,
  },
];

const onSelectPage = jest.fn();

const renderPanel = (pages = PAGES, isLoading = false, selectedUrls: string[] = []) => {
  return render(
    <TopPagesPanel
      pages={pages}
      isLoading={isLoading}
      selectedUrls={selectedUrls}
      onSelectPage={onSelectPage}
    />,
    { wrapper: EuiProvider }
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  // Not measured: a column each
  jest.mocked(useResizeObserver).mockReturnValue({ width: 0, height: 0 });
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('TopPagesPanel', () => {
  it('shows a level-2 heading and a row per page with its page loads and load time', () => {
    renderPanel();

    expect(screen.getByRole('heading', { level: 2, name: 'Top pages' })).toBeInTheDocument();
    expect(screen.getByText(/available events/)).toBeInTheDocument();
    expect(screen.getByText('1,533')).toBeInTheDocument();
    expect(screen.getByText('2.41 s')).toBeInTheDocument();
  });

  it('colors the web vitals of a page by their rating, and shows its JS errors', () => {
    renderPanel([routePage()]);

    expect(screen.getByTestId('digitalExperienceTopPageVital-lcp')).toHaveTextContent('2.10 s');
    expect(screen.getByTestId('digitalExperienceTopPageVital-lcp')).toHaveAttribute(
      'data-rating',
      'good'
    );
    expect(screen.getByTestId('digitalExperienceTopPageVital-inp')).toHaveAttribute(
      'data-rating',
      'needsImprovement'
    );
    expect(screen.getByTestId('digitalExperienceTopPageVital-cls')).toHaveTextContent('0.310');
    expect(screen.getByTestId('digitalExperienceTopPageVital-cls')).toHaveAttribute(
      'data-rating',
      'poor'
    );
    expect(screen.getByText('12')).toBeInTheDocument();
  });

  describe('Apdex', () => {
    const SCORED: TopPage[] = [
      {
        url: '/checkout',
        pageLoads: 300,
        loadTimeP75Ms: 2000,
        ...NO_SIGNALS,
        apdex: 0.8,
        apdexSamples: 300,
      },
      {
        url: '/cart',
        pageLoads: 200,
        loadTimeP75Ms: 5000,
        ...NO_SIGNALS,
        apdex: 0.35,
        apdexSamples: 200,
      },
      { url: '/search', pageLoads: 100, loadTimeP75Ms: null, ...NO_SIGNALS, apdex: null },
      {
        url: '/home',
        pageLoads: 50,
        loadTimeP75Ms: 1000,
        ...NO_SIGNALS,
        apdex: 0.95,
        apdexSamples: 50,
      },
    ];

    const pageOrder = () => {
      return screen
        .getAllByTestId('digitalExperienceOverviewTopPageFilter')
        .map((link) => link.textContent);
    };

    it('shows the Apdex of each page with two decimals, and "—" without one, with its explanation in the header', async () => {
      renderPanel(SCORED);

      const header = screen.getByRole('columnheader', { name: /Apdex/ });
      fireEvent.mouseOver(within(header).getByTestId('tableHeaderSortButton'));
      expect(await screen.findByTestId('digitalExperienceApdexExplanation')).toHaveTextContent(
        'Satisfied: load time up to'
      );
      expect(
        screen.getAllByTestId('digitalExperienceTopPageApdex').map((cell) => cell.textContent)
      ).toEqual(['0.80', '0.35', '0.95']);
      expect(
        screen
          .getAllByTestId('digitalExperienceTopPageApdex')
          .map((cell) => cell.getAttribute('data-rating'))
      ).toEqual(['fair', 'poor', 'good']);
      expect(screen.getAllByText('—').length).toBeGreaterThan(0);
    });

    it('keeps the pages as given until the column is sorted', () => {
      renderPanel(SCORED);

      expect(pageOrder()).toEqual(['/checkout', '/cart', '/search', '/home']);
    });

    it('puts the lowest-scoring page first when sorted ascending, and pages without a score last', () => {
      renderPanel(SCORED);

      fireEvent.click(screen.getByRole('button', { name: /Apdex/ }));

      expect(pageOrder()).toEqual(['/cart', '/checkout', '/home', '/search']);
    });

    it('keeps the pages without a score last when sorted descending', () => {
      renderPanel(SCORED);

      fireEvent.click(screen.getByRole('button', { name: /Apdex/ }));
      fireEvent.click(screen.getByRole('button', { name: /Apdex/ }));

      expect(pageOrder()).toEqual(['/home', '/checkout', '/cart', '/search']);
    });
  });

  it('leaves the vitals and errors empty for a page without them, e.g. without a route', () => {
    renderPanel([PAGES[0]]);

    expect(screen.queryByTestId('digitalExperienceTopPageVital-lcp')).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'JS errors' })).toBeInTheDocument();
  });

  it('labels each page like the sessions do, with its full URL in the title', () => {
    renderPanel([
      ...PAGES,
      {
        url: 'https://shop.example.com/#/checkout?step=2',
        pageLoads: 3,
        loadTimeP75Ms: null,
        ...NO_SIGNALS,
      },
    ]);

    expect(screen.getByText('/cart')).toBeInTheDocument();
    expect(screen.getByTitle('https://shop.example.com/cart?step=2')).toBeInTheDocument();
    expect(screen.getByText('/checkout')).toBeInTheDocument();
  });

  it('filters by a page, with its full URL, when its row is clicked', () => {
    renderPanel();

    fireEvent.click(
      screen.getByRole('button', { name: 'Filter by https://shop.example.com/cart?step=2' })
    );

    expect(onSelectPage).toHaveBeenCalledWith('https://shop.example.com/cart?step=2');
  });

  it('shows the pages the Overview is filtered by as pressed, and offers to take them off', () => {
    renderPanel(PAGES, false, ['https://shop.example.com/']);

    expect(
      screen.getByRole('button', { name: 'Stop filtering by https://shop.example.com/' })
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getByRole('button', { name: 'Filter by https://shop.example.com/cart?step=2' })
    ).toHaveAttribute('aria-pressed', 'false');
  });

  describe('with many pages', () => {
    const manyPages = (count: number): TopPage[] =>
      Array.from({ length: count }, (_, index) => ({
        url: `https://shop.example.com/products/${index}`,
        pageLoads: 1000 - index,
        loadTimeP75Ms: 2000,
        ...NO_SIGNALS,
      }));

    it('pages through them ten at a time, most viewed first', () => {
      renderPanel(manyPages(25));

      expect(screen.getByText('/products/0')).toBeInTheDocument();
      expect(screen.getByText('/products/9')).toBeInTheDocument();
      expect(screen.queryByText('/products/10')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('pagination-button-next'));

      expect(screen.getByText('/products/10')).toBeInTheDocument();
      expect(screen.queryByText('/products/0')).not.toBeInTheDocument();
    });

    it('has no pagination while the pages fit on one', () => {
      renderPanel(manyPages(10));

      expect(screen.queryByTestId('pagination-button-next')).not.toBeInTheDocument();
    });
  });

  it('says why the vitals and errors are empty when no page has a route to join them by', () => {
    renderPanel([PAGES[0]]);

    expect(screen.getByText(/which this app does not report/)).toBeInTheDocument();
  });

  it('leaves that out for an app that reports routes, whether or not its pages have vitals yet', () => {
    renderPanel([{ ...PAGES[0], url: '/products/{slug}' }]);

    expect(screen.queryByText(/which this app does not report/)).not.toBeInTheDocument();
  });

  describe('the Core Web Vitals of each page', () => {
    const assessments = () =>
      screen
        .getAllByTestId('digitalExperienceTopPageAssessment')
        .map((badge) => badge.getAttribute('data-assessment'));

    it('passes a page whose vitals are all good, and fails one with a vital that is not', () => {
      renderPanel([
        routePage({ url: '/good', lcpP75Ms: 2000, inpP75Ms: 150, clsP75: 0.05 }),
        routePage({ url: '/slow', lcpP75Ms: 3000, inpP75Ms: 150, clsP75: 0.05 }),
      ]);

      expect(assessments()).toEqual(['pass', 'fail']);
    });

    it('does not rate a page from too few measurements, or a page whose vitals are not reported', () => {
      renderPanel([
        routePage({ url: '/rare', lcpSamples: 3, inpSamples: 2, clsSamples: 3 }),
        { url: 'https://shop.example.com/', pageLoads: 10, loadTimeP75Ms: 900, ...NO_SIGNALS },
      ]);

      expect(assessments()).toEqual(['insufficient', 'notReported']);
    });

    it('passes a page only with LCP and CLS rated, as a page reached by route changes has no LCP', () => {
      renderPanel([
        routePage({ url: '/spa', lcpP75Ms: null, lcpSamples: 0, clsP75: 0.05, inpP75Ms: 150 }),
      ]);

      expect(assessments()).toEqual(['insufficient']);
    });

    it('rates a page by the vitals with enough measurements only', () => {
      // A poor INP from two measurements does not fail a page whose LCP and CLS are good
      renderPanel([routePage({ lcpP75Ms: 2000, clsP75: 0.05, inpP75Ms: 900, inpSamples: 2 })]);

      expect(assessments()).toEqual(['pass']);
    });
  });

  it('counts the route changes of a page apart from its page loads', () => {
    renderPanel([
      routePage({ url: '/a', pageLoads: 148, routeChanges: 60 }),
      routePage({ url: '/b', pageLoads: 20, routeChanges: 0 }),
    ]);

    expect(screen.getByText('60')).toBeInTheDocument();
    expect(screen.getByText(/full page loads and in-app route changes/)).toBeInTheDocument();
  });

  it('hides a percentile of fewer than 10 measurements, and says why', () => {
    renderPanel([routePage({ lcpSamples: 9 })]);

    expect(screen.queryByTestId('digitalExperienceTopPageVital-lcp')).not.toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceTopPageVital-inp')).toBeInTheDocument();
    expect(screen.getAllByTestId('digitalExperienceTopPageUnknown')).toHaveLength(1);
  });

  it('keeps the most viewed pages first, and sorts by a column the user picks, the failing pages first', () => {
    renderPanel([
      // More views than the next page, with fewer page loads
      routePage({
        url: '/good',
        pageLoads: 50,
        routeChanges: 500,
        lcpP75Ms: 2000,
        inpP75Ms: 150,
        clsP75: 0.05,
      }),
      routePage({ url: '/slow', pageLoads: 100, lcpP75Ms: 3000, inpP75Ms: 150, clsP75: 0.05 }),
    ]);
    const pageOrder = () =>
      screen
        .getAllByTestId('digitalExperienceOverviewTopPageFilter')
        .map((link) => link.textContent);

    expect(pageOrder()).toEqual(['/good', '/slow']);
    // Ascending, then descending: failed before passed
    fireEvent.click(screen.getByRole('button', { name: /Core Web Vitals/ }));
    fireEvent.click(screen.getByRole('button', { name: /Core Web Vitals/ }));
    expect(pageOrder()).toEqual(['/slow', '/good']);
  });

  it('sorts by a column whose header has a tooltip, as by any other', () => {
    renderPanel([
      routePage({ url: '/busy', pageLoads: 50, routeChanges: 500 }),
      routePage({ url: '/calm', pageLoads: 100, routeChanges: 60 }),
    ]);
    const pageOrder = () =>
      screen
        .getAllByTestId('digitalExperienceOverviewTopPageFilter')
        .map((link) => link.textContent);

    // Ascending: the fewest route changes first
    fireEvent.click(screen.getByRole('button', { name: /Route changes/ }));
    expect(pageOrder()).toEqual(['/calm', '/busy']);
  });

  it('pairs values in one column each where the panel is too narrow for all of them', () => {
    jest.mocked(useResizeObserver).mockReturnValue({ width: 900, height: 0 });
    renderPanel([routePage({ url: '/busy', pageLoads: 50, routeChanges: 500 })]);

    expect(screen.queryByRole('button', { name: /^Page loads$/ })).not.toBeInTheDocument();
    const views = screen.getByRole('button', { name: /Page loads.*Route changes/ });
    expect(views).toBeInTheDocument();
    expect(screen.getByText('50')).toBeInTheDocument();
    expect(screen.getByText('500')).toBeInTheDocument();
    // Every vital stays, in the one Core Web Vitals column
    expect(screen.getByTestId('digitalExperienceTopPageVital-lcp')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceTopPageVital-cls')).toBeInTheDocument();
  });

  describe('the failed requests and exits of each page', () => {
    const RESPONSE: ApplicationEntryPagesResponse = {
      hasSummaries: true,
      // So that the page's entries and bounce rate are known, and only its new columns are not
      entryPages: [{ page: '/rare', sessions: 20, recordedSessions: 20, bounceRate: 0.1 }],
      isComplete: true,
      pageSessions: [
        { page: '/busy', viewed: 200, recordedViewed: 200, failedRequests: 30, exits: 50 },
        { page: '/calm', viewed: 40, recordedViewed: 40, failedRequests: 0, exits: 4 },
        { page: '/rare', viewed: 6, recordedViewed: 6, failedRequests: 3, exits: 3 },
      ],
      pageSessionsComplete: { viewed: true, failedRequests: true, exits: true },
      summariesWithoutRoutes: false,
    };
    const sessionsHref = jest.fn<string, Parameters<PageEntries['sessionsHref']>>(
      (query) =>
        `/sessions?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, `${v}`]))}`
    );
    const renderWithEntries = (overrides: Partial<PageEntries> = {}) =>
      render(
        <TopPagesPanel
          pages={[
            routePage({ url: '/busy', pageLoads: 300 }),
            routePage({ url: '/calm', pageLoads: 100 }),
            routePage({ url: '/rare', pageLoads: 10 }),
            routePage({ url: '/new', pageLoads: 5 }),
          ]}
          isLoading={false}
          selectedUrls={[]}
          onSelectPage={onSelectPage}
          entries={{
            response: RESPONSE,
            isLoading: false,
            error: undefined,
            hasQuery: false,
            sessionsHref,
            ...overrides,
          }}
        />,
        { wrapper: EuiProvider }
      );
    const rowOf = (page: string) => screen.getByRole('row', { name: new RegExp(`^.*${page}`) });

    it('shows the share of the sessions that viewed a page with a failed request, and its exits with their rate', () => {
      renderWithEntries();

      const busy = rowOf('/busy');
      expect(within(busy).getByTestId('digitalExperienceTopPageFailedRequests')).toHaveTextContent(
        '15%'
      );
      expect(within(busy).getByTestId('digitalExperienceTopPageExits')).toHaveTextContent('50');
      expect(within(busy).getByTestId('digitalExperienceTopPageExitRate')).toHaveTextContent('25%');
    });

    it('opens the sessions with a failed request on the page, and those that ended on it', () => {
      renderWithEntries();

      const busy = rowOf('/busy');
      expect(within(busy).getByTestId('digitalExperienceTopPageFailedRequests')).toHaveAttribute(
        'href',
        '/sessions?failedRequestPage=%2Fbusy'
      );
      expect(within(busy).getByTestId('digitalExperienceTopPageExits')).toHaveAttribute(
        'href',
        '/sessions?exitPage=%2Fbusy'
      );
    });

    it('links no count of none', () => {
      renderWithEntries();

      const calm = rowOf('/calm');
      expect(within(calm).getByTestId('digitalExperienceTopPageFailedRequests')).toHaveTextContent(
        '0%'
      );
      expect(
        within(calm).getByTestId('digitalExperienceTopPageFailedRequests')
      ).not.toHaveAttribute('href');
    });

    it('shows no rate of too few sessions that viewed the page, but its exits', () => {
      renderWithEntries();

      const rare = rowOf('/rare');
      expect(within(rare).getByTestId('digitalExperienceTopPageExits')).toHaveTextContent('3');
      expect(within(rare).queryByTestId('digitalExperienceTopPageFailedRequests')).toBeNull();
      expect(within(rare).queryByTestId('digitalExperienceTopPageExitRate')).toBeNull();
      expect(within(rare).getAllByTestId('digitalExperienceTopPageUnknown')).toHaveLength(2);
    });

    it('shows no rate for a page no session viewed, instead of 0%', () => {
      renderWithEntries();

      const none = rowOf('/new');
      expect(within(none).queryByTestId('digitalExperienceTopPageFailedRequests')).toBeNull();
      expect(within(none).queryByTestId('digitalExperienceTopPageExitRate')).toBeNull();
    });

    it('shows none of them, instead of zeros, without session summaries or with a query', () => {
      renderWithEntries({ response: { ...RESPONSE, hasSummaries: false } });
      expect(screen.queryByTestId('digitalExperienceTopPageFailedRequests')).toBeNull();
      expect(screen.queryByTestId('digitalExperienceTopPageExits')).toBeNull();
    });

    it('pairs the exits and their rate in one column where the panel is too narrow', () => {
      jest.mocked(useResizeObserver).mockReturnValue({ width: 900, height: 0 });
      renderWithEntries();

      expect(screen.queryByRole('button', { name: /^Exit rate$/ })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Exits.*Exit rate/ })).toBeInTheDocument();
      const busy = rowOf('/busy');
      expect(within(busy).getByTestId('digitalExperienceTopPageExits')).toHaveTextContent('50');
      expect(within(busy).getByTestId('digitalExperienceTopPageExitRate')).toHaveTextContent('25%');
    });

    it('sorts by the exits, the pages with the most first', () => {
      renderWithEntries();

      fireEvent.click(screen.getByRole('button', { name: /^Exits$/ }));
      const pages = () =>
        screen
          .getAllByTestId('digitalExperienceOverviewTopPageFilter')
          .map((link) => link.textContent);
      // Ascending first, then descending
      fireEvent.click(screen.getByRole('button', { name: /^Exits$/ }));
      expect(pages()[0]).toContain('/busy');
    });
  });

  describe('the details of a page', () => {
    const onFilterToPage = jest.fn();
    const panelWith = (pages: TopPage[]) => (
      <TopPagesPanel
        pages={pages}
        isLoading={false}
        selectedUrls={[]}
        onSelectPage={onSelectPage}
        detailsContext={{ serviceName: 'shop', searchParams: {}, onFilterToPage }}
      />
    );
    const renderWithDetails = (pages = [routePage()]) =>
      render(panelWith(pages), { wrapper: EuiProvider });

    it('closes when its page leaves the list, rather than opening again if it comes back', () => {
      const { rerender } = renderWithDetails();
      fireEvent.click(screen.getByTestId('digitalExperienceTopPageDetails'));

      rerender(panelWith([routePage({ url: '/other' })]));
      rerender(panelWith([routePage()]));
      expect(screen.queryByTestId('pageDetailsFlyout')).not.toBeInTheDocument();
    });

    it('opens for the page of the row, and closes', () => {
      renderWithDetails();

      fireEvent.click(screen.getByTestId('digitalExperienceTopPageDetails'));
      expect(screen.getByTestId('pageDetailsFlyout')).toHaveTextContent('/products/{slug}');
      fireEvent.click(screen.getByTestId('flyoutClose'));
      expect(screen.queryByTestId('pageDetailsFlyout')).not.toBeInTheDocument();
    });

    it('filters the Overview by the page, or by the page and a segment of it, from the details', () => {
      renderWithDetails();
      fireEvent.click(screen.getByTestId('digitalExperienceTopPageDetails'));

      fireEvent.click(screen.getByTestId('flyoutFilter'));
      expect(onFilterToPage).toHaveBeenLastCalledWith('/products/{slug}', undefined);

      fireEvent.click(screen.getByTestId('flyoutFilterSegment'));
      expect(onFilterToPage).toHaveBeenLastCalledWith('/products/{slug}', {
        dimension: 'country',
        value: 'IN',
      });
      // Included at once, not toggled one by one
      expect(onSelectPage).not.toHaveBeenCalled();
    });

    it('steps to the next page in the order the table is sorted in', () => {
      renderWithDetails([
        routePage({ url: '/good', pageLoads: 500, lcpP75Ms: 2000, inpP75Ms: 150, clsP75: 0.05 }),
        routePage({ url: '/slow', pageLoads: 300, lcpP75Ms: 3000, inpP75Ms: 150, clsP75: 0.05 }),
        routePage({ url: '/fine', pageLoads: 100, lcpP75Ms: 2000, inpP75Ms: 150, clsP75: 0.05 }),
      ]);
      // Failed first, then the passed pages in the order they were listed
      fireEvent.click(screen.getByRole('button', { name: /Core Web Vitals/ }));
      fireEvent.click(screen.getByRole('button', { name: /Core Web Vitals/ }));

      fireEvent.click(screen.getAllByTestId('digitalExperienceTopPageDetails')[0]);
      expect(screen.getByTestId('flyoutPage')).toHaveTextContent('/slow');
      expect(screen.getByTestId('flyoutPosition')).toHaveTextContent('1/3');

      fireEvent.click(screen.getByTestId('flyoutNext'));
      expect(screen.getByTestId('flyoutPage')).toHaveTextContent('/good');
      expect(screen.getByTestId('flyoutPosition')).toHaveTextContent('2/3');
    });

    it('has no expand button without what the details are read in', () => {
      renderPanel();

      expect(screen.queryByTestId('digitalExperienceTopPageDetails')).not.toBeInTheDocument();
    });
  });

  it('shows a spinner, not the rows, while loading', () => {
    renderPanel(PAGES, true);

    expect(screen.getByTestId('digitalExperienceOverviewTopPagesLoading')).toBeInTheDocument();
    expect(screen.queryByText('1,533')).not.toBeInTheDocument();
  });

  it('shows the empty state without pages', () => {
    renderPanel([]);

    expect(screen.getByTestId('digitalExperienceOverviewTopPagesEmpty')).toHaveTextContent(
      'No page loads in the available events.'
    );
    expect(screen.getByTestId('digitalExperienceOverviewTopPagesDocsLink')).toHaveAttribute(
      'target',
      '_blank'
    );
  });
});
