/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { NIGHTSHIFT_UI_PRIVILEGES } from '@kbn/nightshift-shared';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { WikiTab } from './tab';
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
  useOwnershipServices: () => ({
    data: {
      services: [
        // Seen in data, not accepted: Known.
        {
          id: 'checkout',
          name: 'checkout',
          status: 'suggested',
          seen_in_data: { last_seen: '2026-12-09T00:00:00.000Z' },
        },
        { id: 'billing', name: 'billing', status: 'confirmed' },
      ],
    },
  }),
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
const rowIds = () =>
  screen
    .queryAllByTestId(/^nightshiftKnowledgeListOpen-/)
    .map((el) => el.getAttribute('data-test-subj')!.replace('nightshiftKnowledgeListOpen-', ''))
    .sort();
const stateOf = (id: string) => screen.queryByTestId(`nightshiftEntryState-${id}`);

beforeEach(() => {
  window.localStorage.clear();
  resetSessionGroupChoice();
  jest.clearAllMocks();
});

describe('WikiTab: state on teams and services', () => {
  it('shows confirmed, known and suggested on rows, and nothing on other types or records with none', () => {
    renderTab('?group=none');
    expect(stateOf('service:billing')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Confirmed')
    );
    expect(stateOf('team:cloud')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Confirmed')
    );
    expect(stateOf('service:checkout')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Known: seen in data')
    );
    expect(stateOf('team:sre')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Discovered')
    );
    // A service with only a wiki page has no ownership record; runbooks and alerts have no state.
    expect(stateOf('service:orphan')).toBeNull();
    expect(stateOf('page:wiki_runbook_a')).toBeNull();
    expect(stateOf('page:wiki_alert_b')).toBeNull();
  });

  it('shows the icon on rows inside a group too', () => {
    renderTab('?group=type&type=service');
    expect(stateOf('service:billing')).toBeInTheDocument();
    expect(stateOf('service:orphan')).toBeNull();
  });

  it('filters to a state from the URL, as a "State: Discovered" pill', () => {
    renderTab('?group=none&state=suggested');
    expect(screen.getByTestId('nightshiftKnowledgePill-state-suggested')).toHaveTextContent(
      'State: Discovered'
    );
    expect(rowIds()).toEqual(['team:sre']);
  });

  it('applies several states, and only teams and services ever match', () => {
    renderTab('?group=none&state=known&state=suggested');
    expect(rowIds()).toEqual(['service:checkout', 'team:sre']);
  });

  it('clicking the icon filters to that state, and clicking it again clears it', () => {
    renderTab('?group=none');
    fireEvent.click(stateOf('team:sre')!);
    expect(params().getAll('state')).toEqual(['suggested']);
    expect(rowIds()).toEqual(['team:sre']);
    expect(screen.getByTestId('nightshiftKnowledgePill-state-suggested')).toBeInTheDocument();
    fireEvent.click(stateOf('team:sre')!);
    expect(params().getAll('state')).toEqual([]);
    expect(screen.queryByTestId('nightshiftKnowledgePill-state-suggested')).toBeNull();
    expect(rowIds().length).toBeGreaterThan(1);
  });

  it('combines with the type filter', () => {
    renderTab('?group=none&type=service&state=confirmed');
    expect(rowIds()).toEqual(['service:billing']);
  });

  it('combines with Learned in', () => {
    renderTab('?group=none&learned_in=scan-1&state=confirmed');
    // Cloud was added by a person, so the scan did not write it.
    expect(rowIds()).toEqual(['service:billing']);
  });
});

describe('WikiTab: the overview strip only filters the wiki', () => {
  it('a Team type chip filters the wiki, never leaving for another page', () => {
    renderTab('?group=none');
    // The mocked app services have no navigateToApp: leaving the wiki would throw.
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeTypeChip-team'));
    expect(params().getAll('type')).toEqual(['team']);
  });
});
