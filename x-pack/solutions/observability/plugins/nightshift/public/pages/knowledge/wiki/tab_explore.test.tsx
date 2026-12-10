/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { WikiTab } from './tab';
import { fakeContext } from './explore/explore_test_utils';

const pages = [
  {
    id: 'wiki_runbook_a',
    title: 'Shipping quote runbook',
    entity_type: 'runbook',
    status: 'tentative',
    corroborations: 0,
    updated_at: '2026-12-01T00:00:00.000Z',
  },
  {
    id: 'wiki_alert_b',
    title: 'Shipping latency alert',
    entity_type: 'alert',
    status: 'tentative',
    corroborations: 0,
    updated_at: '2026-12-01T00:00:00.000Z',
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
  useWikiPages: () => ({ data: { pages }, isLoading: false, isError: false }),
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
          status: 'confirmed',
          aliases: [],
          history: [],
          services: [{ name: 'shipping', status: 'confirmed' }],
        },
      ],
    },
  }),
}));
jest.mock('../../../data/investigations/use_fetch_investigation_services', () => ({
  useFetchInvestigationServices: () => ({ services: [{ service: 'shipping', count: 1 }] }),
}));
jest.mock('./use_ask_nightshift', () => ({
  useAskNightshift: () => jest.fn(),
  useAskNightshiftMessage: () => jest.fn(),
}));
jest.mock('./sources', () => ({
  useSourceResolver: () => (id: string) => ({ id, name: id, icon: 'plugs' }),
  SourceLogos: () => null,
}));
jest.mock('./use_investigation_infos', () => ({
  useInvestigationInfos: () => ({ infos: new Map(), labelOf: (id: string) => id }),
  useInvestigationInfo: () => undefined,
  investigationLabel: (_info: unknown, id: string) => id,
}));
jest.mock('./entry_flyout', () => ({ EntryFlyout: () => null }));

let search = '';
const Probe = () => {
  search = useLocation().search;
  return null;
};
const renderTab = (initial: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EuiProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={[`/knowledge/wiki${initial}`]}>
            <WikiTab />
            <Probe />
          </MemoryRouter>
        </I18nProvider>
      </EuiProvider>
    </QueryClientProvider>
  );

let getContext: jest.SpyInstance;
beforeEach(() => {
  window.localStorage.clear();
  getContext = jest
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(() => fakeContext().ctx as unknown as RenderingContext);
});
afterEach(() => getContext.mockRestore());

describe('WikiTab: Explore view', () => {
  it('is a third view, kept in the URL', () => {
    renderTab('');
    // The graph is the default, so it has no view in the URL.
    expect(screen.getByTestId('nightshiftExploreView')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeViewList'));
    expect(new URLSearchParams(search).get('view')).toBe('list');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeViewExplore'));
    expect(new URLSearchParams(search).get('view')).toBeNull();
  });

  it('shows the explore canvas with its rail and Group by, not the map or the list', () => {
    renderTab('?view=explore');
    const view = screen.getByTestId('nightshiftExploreView');
    expect(view).toHaveAttribute('data-mode', 'explore');
    expect(screen.queryByTestId('nightshiftKnowledgeMap')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftExploreCanvas')).toContainElement(
      screen.getByTestId('nightshiftKnowledgeGroupBy')
    );
    expect(
      within(screen.getByTestId('nightshiftExploreRail')).getByTestId(
        'nightshiftExploreKind-runbook'
      )
    ).toBeInTheDocument();
  });

  it('follows the filters: a type filter leaves only that type in the rail', () => {
    renderTab('?view=explore&type=alert');
    const rail = screen.getByTestId('nightshiftExploreRail');
    expect(within(rail).getByTestId('nightshiftExploreKindCount-alert')).toHaveTextContent('1');
    expect(within(rail).queryByTestId('nightshiftExploreKind-runbook')).not.toBeInTheDocument();
  });
});
