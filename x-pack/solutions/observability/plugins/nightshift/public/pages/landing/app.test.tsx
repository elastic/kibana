/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { usePageReady } from '@kbn/ebt-tools/react';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { useStatusSignal } from '@kbn/agentic-investigations-plugin/public';
import { NIGHTSHIFT_UI_PRIVILEGES } from '@kbn/nightshift-shared';
import React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { NightshiftApp } from './app';
import type { InvestigationSectionState } from '../../data/investigations/use_investigation_sections';
import { useInvestigationSections } from '../../data/investigations/use_investigation_sections';
import { NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY } from '../../data/investigations/use_fetch_investigations';
import { useTeams } from '../../data/ownership/use_ownership';
import { useKibana } from '../../hooks/use_kibana';
import { useDetectionSetupBanner } from './use_detection_setup_banner';

jest.mock('../../data/investigations/use_investigation_sections');
jest.mock('../../data/ownership/use_ownership');
jest.mock('@kbn/agentic-investigations-plugin/public', () => ({
  useStatusSignal: jest.fn(),
}));
jest.mock('../../hooks/use_kibana');
jest.mock('@kbn/ebt-tools/react');
jest.mock('../../components/entities/investigation/use_investigation_assignees', () => ({
  useInvestigationAssignees: () => () => null,
}));
jest.mock('./use_detection_setup_banner');
// Stands in for the shared Service filter, whose options come from two queries of their own.
jest.mock('../investigations/investigation_filters', () => ({
  InvestigationServiceFilter: ({
    selected,
    onChange,
    testSubject,
  }: {
    selected: string[];
    onChange: (selected: string[]) => void;
    testSubject: string;
  }) => (
    <button type="button" data-test-subj={testSubject} onClick={() => onChange(['cart', 'payments'])}>
      {`services: ${selected.join(',')}`}
    </button>
  ),
}));
jest.mock('../../data/source_scan/use_scans', () => ({
  useScans: () => ({ connectors: [], anyRunning: false, anyFailedRecently: false }),
}));
jest.mock('../../components/ui/time_range_picker', () => ({
  NightshiftTimeRangePicker: ({
    start,
    end,
    showRefreshButton,
  }: {
    start: string;
    end: string;
    showRefreshButton?: boolean;
  }) => (
    <div data-test-subj="nightshiftInvestigationsTimeRangePicker">
      {`${start} to ${end}`}
      {showRefreshButton && <button data-test-subj="stubRefresh" type="button" />}
    </div>
  ),
}));

const mockUseInvestigationSections = useInvestigationSections as jest.Mock;
const mockUseKibana = useKibana as jest.Mock;
const mockUseTeams = useTeams as jest.Mock;
const mockUsePageReady = usePageReady as jest.Mock;
const mockUseDetectionSetupBanner = useDetectionSetupBanner as jest.Mock;

const makeInvestigation = (
  id: string,
  title: string,
  overrides: Partial<InvestigationSummary> = {}
): InvestigationSummary => ({
  id,
  title,
  title_pending: false,
  created_at: '2026-09-11T09:00:00.000Z',
  updated_at: '2026-09-11T09:00:00.000Z',
  agent_id: 'nightshift.investigation',
  metadata: { status: 'open' },
  in_progress: false,
  subjects: [],
  ...overrides,
});

const investigation = makeInvestigation('investigation-1', 'Checkout errors', {
  in_progress: true,
  metadata: { status: 'open', summary: 'Checkout errors are elevated' },
});

const criticalInvestigation = makeInvestigation('investigation-critical', 'Critical checkout', {
  metadata: { status: 'open', severity: 'critical', summary: 'Checkout is down' },
});

const highInvestigation = makeInvestigation('investigation-high', 'High latency', {
  metadata: { status: 'open', severity: 'high', summary: 'Latency is high' },
});

/** Stands in for the shared card the agentic investigations plugin provides. */
const InvestigationCard = ({
  investigation: item,
  onClick,
}: {
  investigation: InvestigationSummary;
  onClick?: (item: InvestigationSummary) => void;
}) => (
  <button type="button" onClick={() => onClick?.(item)}>
    {item.metadata.summary ?? item.title}
  </button>
);

const closeConversationDetails = jest.fn();
const openConversationDetails = jest.fn();
const reportEvent = jest.fn();
const analytics = { reportEvent };
const dismissDetectionSetupBanner = jest.fn();

const refetchAll = jest.fn();

const manageCapabilities = {
  [NIGHTSHIFT_UI_PRIVILEGES.show]: true,
  [NIGHTSHIFT_UI_PRIVILEGES.manage]: true,
};

// jsdom implements neither, and scrolling to a section is how a tile and `?severity=` both work.
const scrollTo = jest.fn();
Element.prototype.scrollTo = scrollTo;

function makeSection(
  id: InvestigationSectionState['id'],
  overrides: Partial<InvestigationSectionState> = {}
): InvestigationSectionState {
  return {
    id,
    investigations: [],
    total: 0,
    matchTotal: 0,
    hasMore: false,
    isInitialLoading: false,
    isFetchingNextPage: false,
    isFetching: false,
    isPreviousData: false,
    error: null,
    fetchNextPage: jest.fn(),
    refetch: jest.fn(),
    ...overrides,
  };
}

function setSections({
  sections,
  hasActiveInvestigations = false,
  activeInvestigationCount,
  isInitialLoading = false,
  isOpenInitialLoading = isInitialLoading,
  isFetching = false,
  areSeverityCountsLoading = false,
  hasSeverityCountsError = false,
}: {
  sections: InvestigationSectionState[];
  hasActiveInvestigations?: boolean;
  activeInvestigationCount?: number;
  isInitialLoading?: boolean;
  isOpenInitialLoading?: boolean;
  isFetching?: boolean;
  areSeverityCountsLoading?: boolean;
  hasSeverityCountsError?: boolean;
}) {
  const sectionTotal = (id: InvestigationSectionState['id']) =>
    sections.find((section) => section.id === id)?.total ?? 0;
  // Mirrors the hook: the counts cover the finished investigations the tier sections hold.
  const severityCounts = {
    critical: sectionTotal('critical'),
    high: sectionTotal('high'),
    medium: sectionTotal('medium'),
    low: sectionTotal('low'),
  };
  const resolvedActiveCount =
    activeInvestigationCount ?? (hasActiveInvestigations ? sectionTotal('in-progress') : 0);
  const openSections = sections.filter((section) => section.id !== 'closed');
  const totalCount = sections.reduce((sum, section) => sum + section.total, 0);
  mockUseInvestigationSections.mockReturnValue({
    sections,
    severityCounts,
    // Tests without a search treat filtered and unfiltered counts as the same.
    unfilteredSeverityCounts: severityCounts,
    areSeverityCountsLoading,
    areUnfilteredSeverityCountsLoading: false,
    areSeverityCountsStale: false,
    hasSeverityCountsError,
    hasActiveInvestigations: hasActiveInvestigations || resolvedActiveCount > 0,
    activeInvestigationCount: resolvedActiveCount,
    isInitialLoading,
    isOpenInitialLoading,
    isFetching,
    totalCount,
    openTotalCount: openSections.reduce((sum, section) => sum + section.total, 0),
    loadedCount: openSections.reduce((sum, section) => sum + section.investigations.length, 0),
    refetchAll,
  });
}

function defaultSections(
  overrides: Partial<
    Record<InvestigationSectionState['id'], Partial<InvestigationSectionState>>
  > = {}
): InvestigationSectionState[] {
  return [
    makeSection('in-progress', overrides['in-progress']),
    makeSection('critical', overrides['critical']),
    makeSection('high', overrides['high']),
    makeSection('medium', overrides['medium']),
    makeSection('low', overrides['low']),
    makeSection('not-rated', overrides['not-rated']),
  ];
}

function LocationProbe(): React.ReactElement {
  return <span data-test-subj="locationProbe">{useLocation().search}</span>;
}

const queryClient = new QueryClient();
const invalidateQueries = jest.spyOn(queryClient, 'invalidateQueries');

function renderApp({
  initialEntries = ['/'],
  client = queryClient,
}: {
  initialEntries?: string[];
  client?: QueryClient;
} = {}) {
  return render(
    <I18nProvider>
      <MemoryRouter initialEntries={initialEntries}>
        <NightshiftApp />
        <LocationProbe />
      </MemoryRouter>
    </I18nProvider>,
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    }
  );
}

describe('NightshiftApp', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockUseTeams.mockReturnValue({
      data: {
        teams: [
          {
            slug: 'checkout',
            name: 'Checkout',
            status: 'confirmed',
            services: [
              { name: 'cart', status: 'suggested' },
              { name: 'payments', status: 'suggested' },
              { name: 'checkout', status: 'confirmed' },
            ],
          },
          { slug: 'quiet', name: 'Quiet', status: 'confirmed', services: [] },
        ],
      },
    });
    refetchAll.mockClear();
    reportEvent.mockClear();
    scrollTo.mockClear();
    mockUsePageReady.mockClear();
    dismissDetectionSetupBanner.mockClear();
    mockUseDetectionSetupBanner.mockReturnValue({
      isVisible: false,
      dismiss: dismissDetectionSetupBanner,
    });
    mockUseKibana.mockReturnValue({
      services: {
        analytics,
        http: { basePath: { get: () => '' } },
        application: {
          capabilities: { nightshift: manageCapabilities },
          getUrlForApp: (appId: string, { path }: { path?: string } = {}) =>
            `/app/${appId}${path ?? ''}`,
        },
        nightshiftInvestigations: { investigationsClient: {} },
        agenticInvestigations: { InvestigationCard },
        agentBuilder: { openConversationDetails },
        notifications: { toasts: { addSuccess: jest.fn() } },
      },
    });
    openConversationDetails.mockReset().mockImplementation(async () => closeConversationDetails);
    closeConversationDetails.mockReset();
    setSections({
      sections: defaultSections({
        'in-progress': { investigations: [investigation], total: 1 },
      }),
      hasActiveInvestigations: true,
    });
  });

  it('renders investigations and reports the page ready metrics', () => {
    renderApp();

    expect(screen.queryByTestId('o11yNightshiftAppShowAllLink')).not.toBeInTheDocument();
    expect(screen.getByText('Checkout errors are elevated')).toBeInTheDocument();
    expect(screen.getByText('Investigating 1 new problem')).toBeInTheDocument();
    expect(mockUsePageReady).toHaveBeenCalledWith(
      expect.objectContaining({
        isReady: true,
        isRefreshing: false,
        customMetrics: expect.objectContaining({
          key1: 'investigation_count',
          value1: 1,
          key2: 'investigation_total',
          value2: 1,
          key3: 'active_investigation_count',
          value3: 1,
        }),
      })
    );
  });

  it('filters investigations to those modified in the last 7 days by default', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-09T12:00:30.000Z'));
    try {
      renderApp();

      expect(screen.getByTestId('nightshiftInvestigationsTimeRangePicker')).toHaveTextContent(
        'now-7d to now'
      );
      expect(mockUseInvestigationSections).toHaveBeenLastCalledWith(
        expect.objectContaining({
          updatedAfter: '2026-11-02T12:00:30.000Z',
          updatedBefore: undefined,
        })
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('offers a refresh button next to the time range', () => {
    renderApp();

    expect(screen.getByTestId('stubRefresh')).toBeInTheDocument();
  });

  it('filters by the time range in the URL', () => {
    renderApp({ initialEntries: ['/?rangeFrom=now-7d&rangeTo=now-1d'] });

    expect(screen.getByTestId('nightshiftInvestigationsTimeRangePicker')).toHaveTextContent(
      'now-7d to now-1d'
    );
    const [{ updatedAfter, updatedBefore }] = mockUseInvestigationSections.mock.calls.at(-1)!;
    expect(updatedAfter).toBeDefined();
    expect(updatedBefore).toBeDefined();
  });

  it('shows the finished open severity sum when nothing is in progress', () => {
    setSections({
      sections: defaultSections({
        critical: { investigations: [investigation], total: 3 },
        high: { total: 2 },
        medium: { total: 1 },
      }),
    });

    renderApp();

    expect(screen.getByText('6 investigations need you')).toBeInTheDocument();
  });

  describe('Service filter', () => {
    it('writes the picked services to the URL and filters the list by them', () => {
      renderApp({ initialEntries: ['/?team=checkout'] });

      fireEvent.click(screen.getByTestId('nightshiftHomeService'));

      const search = screen.getByTestId('locationProbe').textContent ?? '';
      expect(new URLSearchParams(search).getAll('service')).toEqual(['cart', 'payments']);
      // The Team filter's choice stays.
      expect(new URLSearchParams(search).getAll('team')).toEqual(['checkout']);
      expect(mockUseInvestigationSections).toHaveBeenLastCalledWith(
        expect.objectContaining({ services: ['cart', 'payments'], teams: ['checkout'] })
      );
    });

    it('reads the services from the link and sends none when there are none', () => {
      renderApp({ initialEntries: ['/?service=cart'] });
      expect(screen.getByTestId('nightshiftHomeService')).toHaveTextContent('services: cart');
      expect(mockUseInvestigationSections).toHaveBeenLastCalledWith(
        expect.objectContaining({ services: ['cart'] })
      );
    });

    it('does not filter by service when none is picked', () => {
      renderApp();
      expect(mockUseInvestigationSections).toHaveBeenLastCalledWith(
        expect.objectContaining({ services: undefined })
      );
    });
  });

  it('shows the recommendations below the investigations', () => {
    renderApp();
    const list = screen.getByText('Checkout errors are elevated');
    const recommendations = screen.getByTestId('nightshiftHomeRecommendations');
    expect(
      list.compareDocumentPosition(recommendations) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  describe('with a team picked', () => {
    beforeEach(() => {
      setSections({
        sections: defaultSections({ critical: { investigations: [investigation], total: 3 } }),
      });
    });

    it('names the team in the heading and says what needs confirming for it', () => {
      renderApp({ initialEntries: ['/?team=checkout'] });

      expect(screen.getByText('Checkout: 3 investigations need you')).toBeInTheDocument();
      expect(screen.getByTestId('nightshiftHomeThingsToConfirm')).toHaveTextContent(
        '2 things to confirm for Checkout'
      );
      // Review opens the team's page, where the "To confirm" block lists each item.
      expect(screen.getByTestId('nightshiftHomeThingsToConfirmReview')).toHaveAttribute(
        'href',
        '/app/nightshift/teams?team=checkout'
      );
    });

    it('hides the line when the team has nothing to confirm', () => {
      renderApp({ initialEntries: ['/?team=quiet'] });

      expect(screen.getByText('Quiet: 3 investigations need you')).toBeInTheDocument();
      expect(screen.queryByTestId('nightshiftHomeThingsToConfirm')).not.toBeInTheDocument();
    });

    it('keeps the plain heading and no line without a team', () => {
      renderApp();

      expect(screen.getByText('3 investigations need you')).toBeInTheDocument();
      expect(screen.queryByTestId('nightshiftHomeThingsToConfirm')).not.toBeInTheDocument();
    });

    it('keeps the plain heading when several teams are picked', () => {
      renderApp({ initialEntries: ['/?team=checkout&team=quiet'] });

      expect(screen.getByText('3 investigations need you')).toBeInTheDocument();
      expect(screen.queryByTestId('nightshiftHomeThingsToConfirm')).not.toBeInTheDocument();
    });

    it('brings back the team picked last time, but lets a link name another', () => {
      window.localStorage.setItem('nightshift.home.team', 'checkout');
      const { unmount } = renderApp();
      expect(screen.getByTestId('locationProbe')).toHaveTextContent('team=checkout');
      unmount();

      renderApp({ initialEntries: ['/?team=quiet'] });
      expect(screen.getByTestId('locationProbe')).toHaveTextContent('team=quiet');
      expect(screen.getByTestId('locationProbe')).not.toHaveTextContent('checkout');
    });

    it('still loads when the browser will not give out the remembered team', () => {
      const getItem = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('blocked');
      });

      renderApp();

      expect(screen.getByText('3 investigations need you')).toBeInTheDocument();
      getItem.mockRestore();
    });
  });

  it('shows nothing-urgent copy when the finished open backlog is empty', () => {
    setSections({
      sections: defaultSections(),
    });

    renderApp();

    expect(screen.getByText('Nothing urgent so far')).toBeInTheDocument();
    expect(screen.queryByText('0 investigations need you')).not.toBeInTheDocument();
  });

  it('keeps the loading hero title until severity counts arrive when idle', () => {
    setSections({
      sections: defaultSections(),
      areSeverityCountsLoading: true,
    });

    renderApp();

    expect(screen.getByText('Looking into your data...')).toBeInTheDocument();
  });

  it('uses the API active count for the hero, not the capped in-progress page', () => {
    setSections({
      sections: defaultSections({
        'in-progress': { investigations: [investigation], total: 1 },
      }),
      activeInvestigationCount: 21,
    });

    renderApp();

    expect(screen.getByText('Investigating 21 new problems')).toBeInTheDocument();
  });

  it('does not treat a failed severity-counts load as a zero backlog', () => {
    setSections({
      sections: defaultSections({
        critical: { investigations: [investigation], total: 1 },
      }),
      hasSeverityCountsError: true,
    });

    renderApp();

    expect(screen.getByText("Your investigation count couldn't be loaded")).toBeInTheDocument();
    expect(screen.queryByText('1 investigation needs you')).not.toBeInTheDocument();
  });

  it('dismisses the detection setup banner from its dismiss button', () => {
    mockUseDetectionSetupBanner.mockReturnValue({
      isVisible: true,
      dismiss: dismissDetectionSetupBanner,
    });

    renderApp();

    expect(screen.getByTestId('nightshiftDetectionSetupBannerConfigureButton')).toHaveAttribute(
      'href',
      '/app/nightshift/detections/events'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(dismissDetectionSetupBanner).toHaveBeenCalledTimes(1);
  });

  it('shows the unavailable callout and reports ready when the optional plugin is absent', () => {
    mockUseKibana.mockReturnValue({
      services: {
        analytics,
        application: {
          capabilities: { nightshift: manageCapabilities },
          getUrlForApp: (appId: string, { path }: { path?: string } = {}) =>
            `/app/${appId}${path ?? ''}`,
        },
        notifications: { toasts: { addSuccess: jest.fn() } },
      },
    });
    setSections({ sections: defaultSections() });

    renderApp();

    expect(
      screen.getByText('Investigations are not available in this deployment')
    ).toBeInTheDocument();
    expect(mockUsePageReady).toHaveBeenCalledWith(expect.objectContaining({ isReady: true }));
  });

  it('passes the initial loading state to each section', () => {
    setSections({
      sections: defaultSections({
        'in-progress': { isInitialLoading: true },
        critical: { isInitialLoading: true },
        high: { isInitialLoading: true },
        medium: { isInitialLoading: true },
        low: { isInitialLoading: true },
        'not-rated': { isInitialLoading: true },
      }),
      isInitialLoading: true,
    });

    renderApp();

    expect(
      screen.getByTestId('nightshiftInvestigationSectionSkeleton-in-progress')
    ).toBeInTheDocument();
  });

  it('shows a retry action when every section fails to load', () => {
    const error = new Error('Network unavailable');
    setSections({
      sections: defaultSections({
        'in-progress': { error },
        critical: { error },
        high: { error },
        medium: { error },
        low: { error },
        'not-rated': { error },
      }),
    });

    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refetchAll).toHaveBeenCalledTimes(1);
  });

  it('keeps cached investigations visible when a refresh fails', () => {
    setSections({
      sections: defaultSections({
        'in-progress': {
          investigations: [investigation],
          total: 1,
          error: new Error('Network unavailable'),
        },
      }),
      hasActiveInvestigations: true,
    });

    renderApp();

    expect(screen.getByText('Checkout errors are elevated')).toBeInTheDocument();
    expect(
      screen.getByText('Showing the last loaded results; refreshing failed.')
    ).toBeInTheDocument();
  });

  it('loads more investigations for one severity without touching the others', () => {
    const fetchCritical = jest.fn();
    const fetchHigh = jest.fn();
    setSections({
      sections: defaultSections({
        critical: {
          investigations: [criticalInvestigation],
          total: 11,
          hasMore: true,
          fetchNextPage: fetchCritical,
        },
        high: {
          investigations: [highInvestigation],
          total: 11,
          hasMore: true,
          fetchNextPage: fetchHigh,
        },
      }),
    });

    renderApp();

    fireEvent.click(screen.getByTestId('nightshiftInvestigationSectionShowMore-critical'));
    expect(fetchCritical).toHaveBeenCalledTimes(1);
    expect(fetchHigh).not.toHaveBeenCalled();
  });

  it('hides empty severity sections and keeps populated ones', () => {
    renderApp();

    expect(screen.getByTestId('nightshiftInvestigationSection-in-progress')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftInvestigationSection-critical')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('nightshiftInvestigationSection-not-rated')
    ).not.toBeInTheDocument();
  });

  it('shows a single empty state when there are no investigations, with filters still available', () => {
    setSections({ sections: defaultSections() });

    renderApp();

    expect(screen.getByTestId('nightshiftInvestigationsEmpty')).toHaveTextContent(
      'No open investigations'
    );
    expect(screen.getByTestId('nightshiftInvestigationsSearchInput')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftInvestigationsTimeRangePicker')).toBeInTheDocument();
    expect(
      screen.queryByTestId('nightshiftInvestigationSection-in-progress')
    ).not.toBeInTheDocument();
  });

  it('keeps filters mounted when clearing an empty-result query', () => {
    jest.useFakeTimers();
    try {
      setSections({
        sections: defaultSections({
          'in-progress': { investigations: [investigation], total: 1 },
        }),
        hasActiveInvestigations: true,
      });
      renderApp();

      fireEvent.change(screen.getByTestId('nightshiftInvestigationsSearchInput'), {
        target: { value: 'zzz' },
      });
      setSections({ sections: defaultSections() });

      act(() => {
        jest.advanceTimersByTime(300);
      });
      expect(screen.getByTestId('nightshiftInvestigationsEmpty')).toHaveTextContent(
        'No investigations found'
      );

      const searchInput = screen.getByTestId('nightshiftInvestigationsSearchInput');
      fireEvent.change(searchInput, { target: { value: '' } });
      act(() => {
        jest.advanceTimersByTime(300);
      });

      expect(screen.getByTestId('nightshiftInvestigationsSearchInput')).toBeInTheDocument();
      expect(screen.getByTestId('nightshiftInvestigationsTimeRangePicker')).toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps filters when a search load fails so the query can be cleared', () => {
    const error = new Error('query too long');
    setSections({
      sections: defaultSections({
        'in-progress': { error },
        critical: { error },
        high: { error },
        medium: { error },
        low: { error },
        'not-rated': { error },
      }),
    });

    renderApp({ initialEntries: ['/?q=broken'] });

    expect(screen.getByTestId('nightshiftInvestigationsSearchInput')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftInvestigationsTimeRangePicker')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('caps an overlong search from the URL at the list API max', () => {
    setSections({
      sections: defaultSections({
        'in-progress': { investigations: [investigation], total: 1 },
      }),
      hasActiveInvestigations: true,
    });

    renderApp({ initialEntries: [`/?q=${'a'.repeat(300)}`] });

    expect(screen.getByTestId('nightshiftInvestigationsSearchInput')).toHaveValue('a'.repeat(256));
    expect(mockUseInvestigationSections).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: 'a'.repeat(256) })
    );
  });

  it('normalizes an overlong shared search once for the input and the request', () => {
    setSections({
      sections: defaultSections({
        'in-progress': { investigations: [investigation], total: 1 },
      }),
      hasActiveInvestigations: true,
    });

    // Leading spaces push the real term past the max if truncated before trimming.
    renderApp({
      initialEntries: [`/?q=${encodeURIComponent(`${' '.repeat(256)}checkout`)}`],
    });

    expect(screen.getByTestId('nightshiftInvestigationsSearchInput')).toHaveValue('checkout');
    expect(mockUseInvestigationSections).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: 'checkout' })
    );
  });

  it('does not leave a lone surrogate when capping a shared search URL', () => {
    setSections({
      sections: defaultSections({
        'in-progress': { investigations: [investigation], total: 1 },
      }),
      hasActiveInvestigations: true,
    });

    // 255 BMP chars + emoji (2 UTF-16 units) → naive slice(0, 256) leaves a high surrogate.
    renderApp({ initialEntries: [`/?q=${encodeURIComponent(`${'a'.repeat(255)}😀`)}`] });

    expect(mockUseInvestigationSections).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: 'a'.repeat(255) })
    );
    expect(screen.getByTestId('nightshiftInvestigationsSearchInput')).toHaveValue('a'.repeat(255));
  });

  it('shows the unavailable callout when every section returns 404', () => {
    const notFoundError = Object.assign(new Error('Not Found'), {
      name: 'HttpFetchError',
      request: {},
      response: { status: 404 },
    });
    setSections({
      sections: defaultSections({
        'in-progress': { error: notFoundError },
        critical: { error: notFoundError },
        high: { error: notFoundError },
        medium: { error: notFoundError },
        low: { error: notFoundError },
        'not-rated': { error: notFoundError },
      }),
    });

    renderApp();

    expect(
      screen.getByText('Investigations are not available in this deployment')
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftInvestigationsSearchInput')).not.toBeInTheDocument();
  });

  it('does not scroll from a severity tile with no investigations', () => {
    renderApp();

    fireEvent.click(screen.getByTestId('nightshiftSeverityTile-critical'));
    expect(screen.getByTestId('locationProbe')).toHaveTextContent('');
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('scrolls to a severity section from its tile', async () => {
    setSections({
      sections: defaultSections({
        critical: { investigations: [criticalInvestigation], total: 1 },
      }),
    });

    renderApp();

    fireEvent.click(screen.getByTestId('nightshiftSeverityTile-critical'));
    await waitFor(() => expect(scrollTo).toHaveBeenCalled());
    expect(screen.getByTestId('locationProbe')).toHaveTextContent('?severity=critical');
  });

  it.each([
    ['its severity tile is clicked', undefined],
    ['a ?severity= link points at it', '/?severity=critical'],
  ])('opens a closed section when %s', async (_how, link) => {
    setSections({
      sections: defaultSections({
        critical: { investigations: [criticalInvestigation], total: 1 },
      }),
    });
    window.localStorage.setItem(
      'nightshift.investigations.collapsedSections:default',
      JSON.stringify(['critical'])
    );

    renderApp(link ? { initialEntries: [link] } : undefined);
    if (!link) {
      fireEvent.click(screen.getByTestId('nightshiftSeverityTile-critical'));
    }

    await waitFor(() =>
      expect(screen.getByTestId('nightshiftInvestigationSectionToggle-critical')).toHaveAttribute(
        'aria-expanded',
        'true'
      )
    );
  });

  it('keeps a severity tile actionable when its section failed to load, since it still renders', async () => {
    setSections({
      sections: defaultSections({ critical: { error: new Error('boom') } }),
    });

    renderApp();

    expect(screen.getByTestId('nightshiftInvestigationSection-critical')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftSeverityTile-critical'));
    await waitFor(() => expect(scrollTo).toHaveBeenCalled());
  });

  it('does not show a count of zero on the tiles before the sections have loaded', () => {
    setSections({ sections: defaultSections(), isInitialLoading: true });

    renderApp();

    expect(screen.queryByTestId('nightshiftSeverityTileCount-critical')).not.toBeInTheDocument();
  });

  it("opens the selected investigation's conversation details flyout and clears the URL on close", async () => {
    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'Checkout errors are elevated' }));
    expect(screen.getByTestId('locationProbe')).toHaveTextContent(
      '?investigationId=investigation-1'
    );
    await waitFor(() =>
      expect(openConversationDetails).toHaveBeenCalledWith(
        expect.objectContaining({
          conversationId: 'investigation-1',
          trailingActions: [expect.objectContaining({ iconType: 'link' })],
        })
      )
    );

    const [{ onClose, onConversationUpdated }] = openConversationDetails.mock.calls[0];
    invalidateQueries.mockClear();
    onConversationUpdated();
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY,
    });
    onClose();
    await waitFor(() => expect(screen.getByTestId('locationProbe')).toHaveTextContent(''));
  });

  it('opens the conversation details flyout from an investigation locator link', async () => {
    renderApp({ initialEntries: ['/?investigationId=conversation-9'] });

    await waitFor(() =>
      expect(openConversationDetails).toHaveBeenCalledWith(
        expect.objectContaining({ conversationId: 'conversation-9' })
      )
    );
  });

  it('reports the landing page view once, with the counts it shows', () => {
    setSections({
      sections: defaultSections({
        critical: { investigations: [criticalInvestigation], total: 1 },
        high: { investigations: [highInvestigation], total: 1 },
        'not-rated': { investigations: [investigation], total: 1 },
      }),
    });

    const { rerender } = renderApp();

    expect(reportEvent).toHaveBeenCalledWith('nightshift_homepage_viewed', {
      investigation_count: 3,
      critical_count: 1,
      high_count: 1,
      medium_count: 0,
      low_count: 0,
      unrated_count: 1,
    });

    rerender(
      <I18nProvider>
        <MemoryRouter>
          <NightshiftApp />
        </MemoryRouter>
      </I18nProvider>
    );

    expect(
      reportEvent.mock.calls.filter(([eventType]) => eventType === 'nightshift_homepage_viewed')
    ).toHaveLength(1);
  });

  it('shows no tile counts until the counts query lands, even when the sections have rows', () => {
    const sections = defaultSections({
      critical: { investigations: [criticalInvestigation], total: 1 },
    });
    setSections({ sections, areSeverityCountsLoading: true });

    renderApp();

    expect(screen.queryByTestId('nightshiftSeverityTileCount-critical')).toBeNull();
  });

  it('waits for the severity counts before reporting the landing page view', () => {
    const sections = defaultSections({
      critical: { investigations: [criticalInvestigation], total: 1 },
    });
    setSections({ sections, areSeverityCountsLoading: true });

    const { rerender } = renderApp();

    expect(reportEvent).not.toHaveBeenCalledWith('nightshift_homepage_viewed', expect.anything());

    setSections({ sections });
    rerender(
      <I18nProvider>
        <MemoryRouter>
          <NightshiftApp />
        </MemoryRouter>
      </I18nProvider>
    );

    expect(reportEvent).toHaveBeenCalledWith(
      'nightshift_homepage_viewed',
      expect.objectContaining({ critical_count: 1 })
    );
  });

  it('reports a clicked investigation with the id it opened', async () => {
    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'Checkout errors are elevated' }));

    await waitFor(() =>
      expect(reportEvent).toHaveBeenCalledWith(
        'nightshift_investigation_viewed',
        expect.objectContaining({
          investigation_id: 'investigation-1',
          source: 'click',
          status: 'open',
          in_progress: true,
        })
      )
    );
  });

  it('reports an investigation opened by deep link as such', async () => {
    renderApp({ initialEntries: ['/?investigationId=conversation-9'] });

    await waitFor(() =>
      expect(reportEvent).toHaveBeenCalledWith(
        'nightshift_investigation_viewed',
        expect.objectContaining({ investigation_id: 'conversation-9', source: 'deepLink' })
      )
    );
  });

  it('does not send a whitespace-only search term to the API', () => {
    renderApp({ initialEntries: ['/?q=%20%20'] });

    expect(mockUseInvestigationSections).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: undefined })
    );
    expect(screen.getByTestId('nightshiftInvestigationsSearchInput')).toHaveValue('  ');
  });

  it('sends the trimmed search term to the API', () => {
    renderApp({ initialEntries: ['/?q=%20checkout%20'] });

    expect(mockUseInvestigationSections).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: 'checkout' })
    );
  });

  it('reports a search by length and result count, never by term', async () => {
    setSections({
      sections: defaultSections({
        'in-progress': { investigations: [investigation], total: 1 },
      }),
      hasActiveInvestigations: true,
    });
    renderApp();

    fireEvent.change(screen.getByTestId('nightshiftInvestigationsSearchInput'), {
      target: { value: 'checkout' },
    });

    await waitFor(() =>
      expect(reportEvent).toHaveBeenCalledWith('nightshift_investigations_searched', {
        query_length: 8,
        result_count: 1,
      })
    );
    expect(JSON.stringify(reportEvent.mock.calls)).not.toContain('checkout');
  });

  it('withholds search telemetry while Closed fails and reports the full count after retry', () => {
    const critical = { investigations: [criticalInvestigation], total: 1 };
    const searchedCalls = () =>
      reportEvent.mock.calls.filter(
        ([eventType]) => eventType === 'nightshift_investigations_searched'
      );
    setSections({
      sections: [
        ...defaultSections({ critical }),
        makeSection('closed', { error: new Error('Closed investigations unavailable') }),
      ],
    });
    const { rerender } = renderApp({ initialEntries: ['/?q=checkout'] });

    expect(screen.getByRole('region', { name: 'Critical' })).toHaveTextContent('Checkout is down');
    expect(searchedCalls()).toHaveLength(0);

    setSections({
      sections: [
        ...defaultSections({ critical }),
        makeSection('closed', {
          investigations: [makeInvestigation('closed-checkout', 'Checkout closed')],
          total: 1,
        }),
      ],
    });
    rerender(
      <I18nProvider>
        <MemoryRouter initialEntries={['/?q=checkout']}>
          <NightshiftApp />
        </MemoryRouter>
      </I18nProvider>
    );

    expect(searchedCalls()).toEqual([
      ['nightshift_investigations_searched', { query_length: 8, result_count: 2 }],
    ]);
  });

  describe('Closed investigations with the section queries', () => {
    interface ListQuery {
      status?: string;
      severity?: string[];
      in_progress?: boolean;
      query?: string;
      updated_after?: string;
      updated_before?: string;
      sort_field?: 'created_at' | 'updated_at';
      page?: number;
      per_page?: number;
    }

    let records: InvestigationSummary[];
    let client: QueryClient;
    let closedRequestFails: boolean;
    let closedRequestPending: boolean;

    beforeEach(() => {
      window.localStorage.clear();
      client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      records = [];
      closedRequestFails = false;
      closedRequestPending = false;
      mockUseInvestigationSections.mockImplementation(
        jest.requireActual('../../data/investigations/use_investigation_sections')
          .useInvestigationSections
      );
      const httpGet = jest.fn(async (url: string, { query }: { query: ListQuery }) => {
        if (closedRequestPending && query.status === 'closed') {
          return new Promise(() => {});
        }
        if (closedRequestFails && query.status === 'closed') {
          throw Object.assign(new Error('Closed investigations unavailable'), {
            request: {},
            response: { status: 403 },
          });
        }
        const matching = records.filter(
          (item) =>
            item.metadata.status === (query.status ?? 'open') &&
            item.in_progress === query.in_progress &&
            (!query.severity || query.severity.includes(item.metadata.severity ?? 'none')) &&
            (!query.query || item.title.toLowerCase().includes(query.query.toLowerCase())) &&
            (!query.updated_after || item.updated_at >= query.updated_after) &&
            (!query.updated_before || item.updated_at <= query.updated_before)
        );
        if (url.endsWith('_severity_counts')) {
          return Object.fromEntries(
            ['critical', 'high', 'medium', 'low'].map((severity) => [
              severity,
              matching.filter(({ metadata }) => metadata.severity === severity).length,
            ])
          );
        }
        const sortField = query.sort_field ?? 'created_at';
        matching.sort((left, right) => right[sortField].localeCompare(left[sortField]));
        const page = query.page ?? 1;
        const perPage = query.per_page ?? 20;
        return {
          results: matching.slice((page - 1) * perPage, page * perPage),
          pagination: { page, per_page: perPage, total: matching.length },
        };
      });
      mockUseKibana.mockReturnValue({
        services: {
          ...mockUseKibana().services,
          http: { basePath: { get: () => '' }, get: httpGet },
        },
      });
    });

    afterEach(() => client.clear());

    const fixedWindowUrl = '/?rangeFrom=2026-09-10T00:00:00.000Z&rangeTo=2026-09-12T00:00:00.000Z';
    const closedToggle = () => screen.getByTestId('nightshiftInvestigationSectionToggle-closed');
    const closedSection = () => screen.getByRole('region', { name: 'Closed' });
    const bumpStatus = () => {
      // The flyout persists status on its own QueryClient, then notifies the landing page.
      const onBump = jest.mocked(useStatusSignal).mock.calls.at(-1)?.[0];
      if (!onBump) {
        throw new Error('Landing page is not subscribed to status changes');
      }
      act(() => onBump());
    };

    it('moves finished work to Closed and back with open-only counts, retaining a closed-only page', async () => {
      records = [criticalInvestigation];
      renderApp({ client, initialEntries: [fixedWindowUrl] });

      await screen.findByText('1 investigation needs you');
      expect(screen.getByRole('region', { name: 'Critical' })).toHaveTextContent(
        'Checkout is down'
      );

      records = records.map((item) => ({
        ...item,
        metadata: { ...item.metadata, status: 'closed' },
      }));
      bumpStatus();

      await waitFor(() => {
        expect(screen.queryByRole('region', { name: 'Critical' })).not.toBeInTheDocument();
        expect(screen.getByText('Nothing urgent so far')).toBeInTheDocument();
        expect(screen.getByTestId('nightshiftInvestigationSectionCount-closed')).toHaveTextContent(
          '1'
        );
      });
      expect(screen.getByTestId('nightshiftSeverityTileCount-critical')).toHaveTextContent('0');
      expect(screen.getByTestId('nightshiftInvestigationsSearchInput')).toBeInTheDocument();
      expect(screen.queryByTestId('nightshiftInvestigationsEmpty')).not.toBeInTheDocument();
      expect(closedToggle()).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(closedToggle());
      expect(
        within(closedSection()).getByRole('button', { name: 'Checkout is down' })
      ).toBeVisible();

      records = records.map((item) => ({
        ...item,
        metadata: { ...item.metadata, status: 'open' },
      }));
      bumpStatus();

      await waitFor(() => {
        expect(screen.getByText('1 investigation needs you')).toBeInTheDocument();
        expect(screen.getByRole('region', { name: 'Critical' })).toHaveTextContent(
          'Checkout is down'
        );
        expect(screen.queryByRole('region', { name: 'Closed' })).not.toBeInTheDocument();
      });
    });

    it('searches Closed in the updated-time window and keeps its total when loading more', async () => {
      records = Array.from({ length: 4 }, (_, index) =>
        makeInvestigation(`closed-${index}`, `Checkout ${index}`, {
          updated_at: `2026-11-09T0${index + 1}:00:00.000Z`,
          metadata: { status: 'closed', severity: index % 2 === 0 ? 'critical' : 'high' },
        })
      );
      records.push(
        makeInvestigation('old', 'Checkout old', {
          updated_at: '2026-11-07T00:00:00.000Z',
          metadata: { status: 'closed' },
        }),
        makeInvestigation('new', 'Checkout new', {
          updated_at: '2026-11-11T00:00:00.000Z',
          metadata: { status: 'closed' },
        }),
        makeInvestigation('other', 'Unrelated', {
          updated_at: '2026-11-09T00:00:00.000Z',
          metadata: { status: 'closed' },
        })
      );
      renderApp({
        client,
        initialEntries: [
          '/?q=checkout&rangeFrom=2026-11-08T00:00:00.000Z&rangeTo=2026-11-10T00:00:00.000Z',
        ],
      });

      await waitFor(() =>
        expect(screen.getByTestId('nightshiftInvestigationSectionCount-closed')).toHaveTextContent(
          '4'
        )
      );
      expect(screen.getByTestId('nightshiftInvestigationsSearchInput')).toHaveValue('checkout');
      expect(screen.queryByTestId('nightshiftInvestigationsEmpty')).not.toBeInTheDocument();
      fireEvent.click(closedToggle());
      expect(within(closedSection()).getAllByRole('listitem')).toHaveLength(3);
      expect(mockUsePageReady).toHaveBeenLastCalledWith(
        expect.objectContaining({
          customMetrics: expect.objectContaining({ value1: 0, value2: 0 }),
        })
      );
      expect(
        within(closedSection())
          .getAllByRole('listitem')
          .map((item) => item.textContent)
      ).toEqual(['Checkout 3', 'Checkout 2', 'Checkout 1']);
      fireEvent.click(screen.getByRole('button', { name: 'Show 1 more Closed investigations' }));

      await waitFor(() => expect(within(closedSection()).getAllByRole('listitem')).toHaveLength(4));
      expect(screen.getByTestId('nightshiftInvestigationSectionCount-closed')).toHaveTextContent(
        '4'
      );
      expect(screen.queryByRole('button', { name: /Show .* more Closed/ })).not.toBeInTheDocument();
      expect(reportEvent).toHaveBeenCalledWith('nightshift_investigations_searched', {
        query_length: 8,
        result_count: 4,
      });
    });

    it('exposes a failed Closed request while collapsed, without a false zero, and retries it', async () => {
      closedRequestFails = true;
      records = [
        {
          ...criticalInvestigation,
          metadata: { ...criticalInvestigation.metadata, status: 'closed' },
        },
      ];
      renderApp({ client, initialEntries: [fixedWindowUrl] });

      const retry = await screen.findByRole('button', {
        name: 'Retry loading Closed investigations',
      });
      expect(retry).toBeVisible();
      expect(closedToggle()).toHaveAttribute('aria-expanded', 'false');
      expect(
        screen.queryByTestId('nightshiftInvestigationSectionCount-closed')
      ).not.toBeInTheDocument();
      expect(screen.queryByTestId('nightshiftInvestigationsEmpty')).not.toBeInTheDocument();
      closedRequestFails = false;
      fireEvent.click(retry);

      await waitFor(() =>
        expect(screen.getByTestId('nightshiftInvestigationSectionCount-closed')).toHaveTextContent(
          '1'
        )
      );
      expect(
        screen.queryByRole('button', { name: 'Retry loading Closed investigations' })
      ).not.toBeInTheDocument();
      expect(closedToggle()).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByTestId('nightshiftInvestigationsSearchInput')).toBeInTheDocument();
    });

    it('excludes Closed rows from homepage-viewed and open page-ready metrics', async () => {
      records = [
        criticalInvestigation,
        makeInvestigation('open-unrated', 'Open unrated'),
        makeInvestigation('closed-critical', 'Closed critical', {
          metadata: { status: 'closed', severity: 'critical' },
        }),
        makeInvestigation('closed-unrated', 'Closed unrated', {
          metadata: { status: 'closed' },
        }),
      ];
      renderApp({ client, initialEntries: [fixedWindowUrl] });

      await waitFor(() =>
        expect(screen.getByTestId('nightshiftInvestigationSectionCount-closed')).toHaveTextContent(
          '2'
        )
      );
      await waitFor(() =>
        expect(reportEvent).toHaveBeenCalledWith('nightshift_homepage_viewed', {
          investigation_count: 2,
          critical_count: 1,
          high_count: 0,
          medium_count: 0,
          low_count: 0,
          unrated_count: 1,
        })
      );
      expect(mockUsePageReady).toHaveBeenLastCalledWith(
        expect.objectContaining({
          isReady: true,
          customMetrics: expect.objectContaining({
            key1: 'investigation_count',
            value1: 2,
            key2: 'investigation_total',
            value2: 2,
            key3: 'active_investigation_count',
            value3: 0,
            key4: 'unrated_investigation_count',
            value4: 1,
          }),
        })
      );
    });

    it('renders header and severity tiles once open data loads even while Closed is still loading', async () => {
      closedRequestPending = true;
      records = [criticalInvestigation];
      renderApp({ client, initialEntries: [fixedWindowUrl] });

      await screen.findByText('1 investigation needs you');
      expect(screen.getByTestId('nightshiftSeverityTileCount-critical')).toHaveTextContent('1');
      expect(
        screen.getByTestId('nightshiftInvestigationSectionSkeleton-closed')
      ).toBeInTheDocument();
    });

    it('reports a repeated search again after an intervening search is held back by a failed section', async () => {
      jest.useFakeTimers();
      try {
        records = [
          criticalInvestigation,
          makeInvestigation('closed-checkout', 'Checkout closed', {
            metadata: { status: 'closed' },
          }),
        ];
        renderApp({
          client,
          initialEntries: [
            '/?q=checkout&rangeFrom=2026-09-10T00:00:00.000Z&rangeTo=2026-09-12T00:00:00.000Z',
          ],
        });

        const searchedCalls = () =>
          reportEvent.mock.calls.filter(
            ([eventType]) => eventType === 'nightshift_investigations_searched'
          );

        await waitFor(() =>
          expect(searchedCalls()).toEqual([
            ['nightshift_investigations_searched', { query_length: 8, result_count: 2 }],
          ])
        );

        closedRequestFails = true;
        fireEvent.change(screen.getByTestId('nightshiftInvestigationsSearchInput'), {
          target: { value: 'latency' },
        });
        act(() => {
          jest.advanceTimersByTime(300);
        });

        await screen.findByRole('button', {
          name: 'Retry loading Closed investigations',
        });
        expect(searchedCalls()).toHaveLength(1);

        closedRequestFails = false;
        fireEvent.change(screen.getByTestId('nightshiftInvestigationsSearchInput'), {
          target: { value: 'checkout' },
        });
        act(() => {
          jest.advanceTimersByTime(300);
        });

        await waitFor(() =>
          expect(searchedCalls()).toEqual([
            ['nightshift_investigations_searched', { query_length: 8, result_count: 2 }],
            ['nightshift_investigations_searched', { query_length: 8, result_count: 2 }],
          ])
        );
      } finally {
        jest.useRealTimers();
      }
    });
  });
});
