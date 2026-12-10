/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { NIGHTSHIFT_UI_PRIVILEGES } from '@kbn/nightshift-shared';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { WikiTab } from './tab';
import { fakeContext } from './explore/explore_test_utils';
import { useLearnedInRuns } from './use_learned_in';
import { resetSessionGroupChoice } from './grouping';

const mockScan = {
  kind: 'scan',
  id: 'scan-1',
  label: 'GitHub scan · 9 Dec',
  at: '2026-12-09T10:00:00.000Z',
} as const;
const mockInvestigation = {
  kind: 'investigation',
  id: 'inv-1',
  label: 'Checkout is failing',
  at: '2026-12-01T10:00:00.000Z',
} as const;

const mockPages = () => [
  {
    id: 'wiki_runbook_a',
    title: 'Checkout runbook',
    entity_type: 'runbook',
    status: 'tentative',
    corroborations: 0,
    sources: ['slack'],
    updated_at: '2026-12-01T00:00:00.000Z',
    learned_in: mockInvestigation,
    learned_in_changes: [{ ...mockInvestigation, change: 'created' }],
  },
  {
    id: 'wiki_alert_b',
    title: 'Checkout latency alert',
    entity_type: 'alert',
    status: 'tentative',
    corroborations: 0,
    sources: ['github'],
    updated_at: '2026-12-09T00:00:00.000Z',
    learned_in: mockScan,
    learned_in_changes: [{ ...mockScan, change: 'created' }],
  },
  {
    id: 'wiki_service_orphan',
    title: 'orphan',
    entity_type: 'service',
    status: 'tentative',
    corroborations: 0,
    sources: ['github'],
    updated_at: '2026-12-09T00:00:00.000Z',
    learned_in: mockScan,
    learned_in_changes: [{ ...mockScan, change: 'created' }],
  },
];
jest.mock('./use_source_rescan', () => ({
  WIKI_SCAN_REFETCH_MS: 2500,
  useSourceRescan: () => ({
    sources: [],
    runningIds: new Set<string>(),
    isScanning: () => false,
    rescan: jest.fn(),
  }),
}));
jest.mock('./use_wiki', () => ({
  useWikiPages: () => ({ data: { pages: mockPages() }, isLoading: false, isError: false }),
}));
jest.mock('./use_all_knowledge', () => ({ useAllMemoryPages: () => ({ memories: [] }) }));
jest.mock('../decision_trees/use_decision_trees', () => ({
  useDecisionTrees: () => ({ data: { trees: [] } }),
}));
jest.mock('../../../data/ownership/use_ownership', () => ({
  useTeams: () => ({
    data: {
      teams: [
        {
          slug: 'sre',
          name: 'SRE',
          status: 'suggested',
          aliases: [],
          history: [],
          learned_in: mockScan,
          learned_in_changes: [{ ...mockScan, change: 'created' }],
          services: [
            {
              name: 'checkout',
              status: 'suggested',
              learned_in: mockScan,
              learned_in_changes: [{ ...mockScan, change: 'created' }],
            },
            {
              name: 'billing',
              status: 'confirmed',
              learned_in: mockScan,
              learned_in_changes: [{ ...mockScan, change: 'updated' }],
            },
          ],
        },
        // Added by a person: no Learned in.
        {
          slug: 'cloud',
          name: 'Cloud',
          status: 'confirmed',
          aliases: [],
          history: [],
          services: [],
        },
      ],
    },
  }),
}));
jest.mock('../../../data/investigations/use_fetch_investigation_services', () => ({
  useFetchInvestigationServices: () => ({ services: [] }),
}));
const mockAsk = jest.fn();
jest.mock('./use_ask_nightshift', () => ({
  useAskNightshift: () => jest.fn(),
  useAskNightshiftMessage: () => mockAsk,
}));
jest.mock('./sources', () => ({
  useSourceResolver: () => (id: string) => ({ id, name: id, icon: 'plugs' }),
  SourceLogos: () => null,
}));
jest.mock('./use_investigation_infos', () => ({
  useInvestigationInfos: () => ({
    infos: new Map(),
    labelOf: (id: string) => (id === 'inv-1' ? 'Checkout is failing' : id),
  }),
  useInvestigationInfo: () => undefined,
  investigationLabel: (_info: unknown, id: string) => id,
}));
jest.mock('./entry_flyout', () => ({ EntryFlyout: () => null }));

const mockAccept = {
  team: jest.fn().mockResolvedValue({}),
  service: jest.fn().mockResolvedValue({}),
};
jest.mock('../../../data/ownership/use_ownership_api', () => ({
  useOwnershipServices: () => ({ data: { services: [] } }),
  useOwnershipApiActions: () => ({
    acceptTeam: { mutateAsync: mockAccept.team },
    dismissTeam: { mutateAsync: jest.fn().mockResolvedValue({}) },
    acceptService: { mutateAsync: mockAccept.service },
    dismissService: { mutateAsync: jest.fn().mockResolvedValue({}) },
  }),
}));
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: { capabilities: { nightshift: { [NIGHTSHIFT_UI_PRIVILEGES.manage]: true } } },
      notifications: { toasts: { addSuccess: jest.fn(), addDanger: jest.fn() } },
    },
  }),
}));
jest.mock('./use_learned_in', () => ({
  ...jest.requireActual('./use_learned_in'),
  useLearnedInRuns: jest.fn(),
}));

const run = (
  kind: 'investigation' | 'scan' | 'chat',
  id: string,
  label: string,
  count: number
) => ({
  kind,
  id,
  label,
  at: '2026-12-09T10:00:00.000Z',
  count,
  counts: { wiki: count, teams: 0, services: 0 },
  created: count,
});
const RECENT = [
  run('scan', 'scan-1', 'GitHub scan · 9 Dec', 6),
  run('investigation', 'inv-1', 'Checkout is failing', 1),
];

let search = '';
const LocationProbe = () => {
  search = useLocation().search;
  return null;
};
// The graph is the default view; these tests are about the list unless they ask for a view.
const withList = (query: string) =>
  /[?&]view=/.test(query) ? query : `${query ? `${query}&` : '?'}view=list`;
const renderTab = (query: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EuiProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={[`/knowledge/wiki${withList(query)}`]}>
            <WikiTab />
            <LocationProbe />
          </MemoryRouter>
        </I18nProvider>
      </EuiProvider>
    </QueryClientProvider>
  );
const params = () => new URLSearchParams(search);

beforeEach(() => {
  window.localStorage.clear();
  resetSessionGroupChoice();
  jest.clearAllMocks();
  jest.mocked(useLearnedInRuns).mockImplementation(
    ({ query } = {}) =>
      ({
        data: {
          runs: query ? RECENT.filter((r) => r.label.toLowerCase().includes(query)) : RECENT,
          total: 2,
        },
        isFetching: false,
      }) as never
  );
});

describe('WikiTab: the Learned in dropdown', () => {
  it('sits after Source in the same filter group, as Learned in: Any', () => {
    renderTab('');
    const ids = within(screen.getByTestId('nightshiftWikiFilters'))
      .getAllByTestId(/^nightshiftWikiFilter-(team|service|source|learnedIn)$/)
      .map((el) => el.getAttribute('data-test-subj'));
    expect(ids).toEqual([
      'nightshiftWikiFilter-team',
      'nightshiftWikiFilter-service',
      'nightshiftWikiFilter-source',
      'nightshiftWikiFilter-learnedIn',
    ]);
    expect(screen.getByTestId('nightshiftWikiFilter-learnedIn')).toHaveTextContent(
      'Learned in: Any'
    );
  });

  it('lists the kinds with counts, then the recent runs of each kind', () => {
    renderTab('');
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-learnedIn'));
    expect(
      screen.getByTestId('nightshiftWikiFilter-learnedInOption-kind:investigation')
    ).toHaveTextContent('All investigations');
    expect(screen.getByTestId('nightshiftWikiFilter-learnedInOption-kind:scan')).toHaveTextContent(
      'All scans'
    );
    // Entries per kind come from the list itself: the scan wrote 5 (team, 2 services, orphan, alert).
    expect(screen.getByTestId('nightshiftWikiFilter-learnedInOption-kind:scan')).toHaveTextContent(
      '5'
    );
    expect(
      screen.queryByTestId('nightshiftWikiFilter-learnedInOption-kind:chat')
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId('nightshiftWikiFilter-learnedInHeading-heading-scan')
    ).toHaveTextContent('Recent scans');
    expect(
      screen.getByTestId('nightshiftWikiFilter-learnedInHeading-heading-investigation')
    ).toHaveTextContent('Recent investigations');
    const scanRow = screen.getByTestId('nightshiftWikiFilter-learnedInOption-run:scan-1');
    expect(scanRow).toHaveTextContent('GitHub scan · 9 Dec');
    expect(scanRow).toHaveTextContent('6');
  });

  it('filters to a whole kind with learned_in_kind, and to one run with learned_in', () => {
    renderTab('');
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-learnedIn'));
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-learnedInOption-kind:scan'));
    expect(params().get('learned_in_kind')).toBe('scan');
    expect(params().get('learned_in')).toBeNull();
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-learnedInOption-kind:scan'));
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-learnedInOption-run:inv-1'));
    expect(params().getAll('learned_in')).toEqual(['inv-1']);
    expect(params().get('learned_in_kind')).toBeNull();
  });

  it('shows the chosen run as a chip in the search bar and on the button', () => {
    renderTab('?learned_in=scan-1');
    expect(screen.getByTestId('nightshiftKnowledgePill-learned_in-scan-1')).toHaveTextContent(
      'Learned in: GitHub scan · 9 Dec'
    );
    expect(screen.getByTestId('nightshiftWikiFilter-learnedIn')).toHaveTextContent(
      'Learned in: GitHub scan · 9 Dec'
    );
  });

  it('reads the older investigation param as learned_in, and writes learned_in from then on', () => {
    renderTab('?investigation=inv-1');
    expect(screen.getByTestId('nightshiftKnowledgePill-learned_in-inv-1')).toHaveTextContent(
      'Learned in: Checkout is failing'
    );
    // Only the run's entry is listed.
    expect(
      screen.getByTestId('nightshiftKnowledgeListOpen-page:wiki_runbook_a')
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('nightshiftKnowledgeListOpen-page:wiki_alert_b')
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-learnedIn'));
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-learnedInOption-run:scan-1'));
    expect(params().get('investigation')).toBeNull();
    expect(params().getAll('learned_in').sort()).toEqual(['inv-1', 'scan-1']);
  });

  it('takes several run ids in one param: learned_in=a,b', () => {
    renderTab('?learned_in=scan-1,inv-1&group=none');
    expect(screen.getByTestId('nightshiftKnowledgePill-learned_in-scan-1')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftKnowledgePill-learned_in-inv-1')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftWikiFilter-learnedIn')).toHaveTextContent('Learned in');
  });

  it('searches on the server as you type, after a pause, and lists only what comes back', async () => {
    renderTab('');
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-learnedIn'));
    fireEvent.change(screen.getByTestId('nightshiftWikiFilter-learnedInSearch'), {
      target: { value: 'checkout' },
    });
    await waitFor(() =>
      expect(useLearnedInRuns).toHaveBeenCalledWith(expect.objectContaining({ query: 'checkout' }))
    );
    await waitFor(() =>
      expect(
        screen.queryByTestId('nightshiftWikiFilter-learnedInOption-run:scan-1')
      ).not.toBeInTheDocument()
    );
    expect(screen.getByTestId('nightshiftWikiFilter-learnedInOption-run:inv-1')).toHaveTextContent(
      'Checkout is failing'
    );
    // Searching lists runs only, not the kinds or headings.
    expect(
      screen.queryByTestId('nightshiftWikiFilter-learnedInOption-kind:scan')
    ).not.toBeInTheDocument();
  });

  it('is only asked for runs once it is open', () => {
    renderTab('');
    expect(
      jest.mocked(useLearnedInRuns).mock.calls.every(([options]) => options?.enabled === false)
    ).toBe(true);
  });
});

describe('WikiTab: Group by Learn method', () => {
  it('groups by the kind of work, every scan in one Scan group, the rest Added in Nightshift', () => {
    renderTab('?group=learn_method');
    expect(screen.getByTestId('nightshiftKnowledgeGroup-scan')).toHaveTextContent('Scan');
    expect(screen.getByTestId('nightshiftKnowledgeGroup-investigation')).toHaveTextContent(
      'Investigation'
    );
    expect(screen.getByTestId('nightshiftKnowledgeGroup-__other__')).toHaveTextContent(
      'Added in Nightshift'
    );
  });

  it('still opens from an old group=learned_in link', () => {
    renderTab('?group=learned_in');
    expect(screen.getByTestId('nightshiftKnowledgeGroup-scan')).toBeInTheDocument();
  });

  it('is a choice in the Group by menu', () => {
    renderTab('');
    fireEvent.click(screen.getAllByTestId('nightshiftKnowledgeGroupBy')[0]);
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupByOption-learn_method'));
    expect(params().get('group')).toBe('learn_method');
  });
});

describe('WikiTab: what we found in a scan', () => {
  it('shows a banner with what the scan found, and Clear removes the filter', () => {
    renderTab('?learned_in=scan-1');
    const banner = screen.getByTestId('nightshiftWhatWeFoundBanner');
    expect(banner).toHaveTextContent('What we found in GitHub · 9 Dec:');
    // 1 team (SRE), 3 services (checkout, billing and the page-only orphan, which has no owner),
    // and 1 other wiki entry (the alert).
    expect(screen.getByTestId('nightshiftWhatWeFoundText')).toHaveTextContent(
      '1 team, 3 services (1 need an owner), 1 wiki entry'
    );
    fireEvent.click(screen.getByTestId('nightshiftWhatWeFoundClear'));
    expect(params().get('learned_in')).toBeNull();
    expect(screen.queryByTestId('nightshiftWhatWeFoundBanner')).not.toBeInTheDocument();
  });

  it('has no banner for an investigation, and groups by type by default only for a scan', () => {
    renderTab('?learned_in=inv-1');
    expect(screen.queryByTestId('nightshiftWhatWeFoundBanner')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftKnowledgeGroup-runbook')).not.toBeInTheDocument();
  });

  it('groups by type by default, and an explicit group wins', () => {
    const { unmount } = renderTab('?learned_in=scan-1');
    expect(screen.getByTestId('nightshiftKnowledgeGroup-team')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftKnowledgeGroup-service')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftKnowledgeGroup-alert')).toBeInTheDocument();
    unmount();
    renderTab('?learned_in=scan-1&group=team');
    expect(screen.getByTestId('nightshiftKnowledgeGroup-sre')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftKnowledgeGroup-alert')).not.toBeInTheDocument();
  });

  it('marks entries New or Updated for that run, and services with no owner', () => {
    renderTab('?learned_in=scan-1');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupToggle-team'));
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupToggle-service'));
    expect(screen.getByTestId('nightshiftRunChange-team:sre')).toHaveTextContent('New');
    expect(screen.getByTestId('nightshiftRunChange-service:checkout')).toHaveTextContent('New');
    expect(screen.getByTestId('nightshiftRunChange-service:billing')).toHaveTextContent('Updated');
    expect(screen.getByTestId('nightshiftNeedsOwner-service:orphan')).toHaveTextContent(
      'Needs an owner'
    );
    expect(screen.queryByTestId('nightshiftNeedsOwner-service:checkout')).not.toBeInTheDocument();
  });

  it('confirms every suggested team or service of a group, and one with the tick', async () => {
    renderTab('?learned_in=scan-1');
    // Teams: the suggested SRE team. Services: only checkout is still suggested.
    expect(screen.getByTestId('nightshiftConfirmAll-team')).toHaveTextContent('Confirm all 1');
    expect(screen.getByTestId('nightshiftConfirmAll-service')).toHaveTextContent('Confirm all 1');
    expect(screen.queryByTestId('nightshiftConfirmAll-alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftConfirmAll-team'));
    await waitFor(() => expect(mockAccept.team).toHaveBeenCalledWith({ id: 'sre' }));

    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupToggle-service'));
    fireEvent.click(screen.getByTestId('nightshiftRunConfirm-service:checkout'));
    await waitFor(() =>
      expect(mockAccept.service).toHaveBeenCalledWith({ id: 'checkout', team: 'sre' })
    );
    // Confirmed and orphan records have no tick.
    expect(screen.queryByTestId('nightshiftRunConfirm-service:billing')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftRunConfirm-service:orphan')).not.toBeInTheDocument();
  });

  it('offers help finding owners, which opens the agent with a draft', () => {
    renderTab('?learned_in=scan-1');
    fireEvent.click(screen.getByTestId('nightshiftHelpFindOwners'));
    expect(mockAsk).toHaveBeenCalledWith(
      'Help me find owners for the services we found in GitHub · 9 Dec'
    );
  });
});

describe('WikiTab: Colour by', () => {
  let getContextSpy: jest.SpyInstance;
  beforeEach(() => {
    getContextSpy = jest
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(() => fakeContext().ctx as unknown as RenderingContext);
  });
  afterEach(() => getContextSpy.mockRestore());

  it('offers Type and Confidence only — not Source', () => {
    renderTab('?view=explore');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeMapColourBy'));
    expect(screen.getByTestId('nightshiftKnowledgeMapColourByOption-type')).toBeInTheDocument();
    expect(
      screen.getByTestId('nightshiftKnowledgeMapColourByOption-confidence')
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('nightshiftKnowledgeMapColourByOption-source')
    ).not.toBeInTheDocument();
  });
});
