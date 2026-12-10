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
import { MemoryRouter } from 'react-router-dom';
import { WikiTab } from './tab';
import { fakeContext } from './explore/explore_test_utils';
import { pageNodeId } from './knowledge_graph';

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

// The graph is the default view; these tests are about the list unless they ask for a view.
const withList = (query: string) =>
  /[?&]view=/.test(query) ? query : `${query ? `${query}&` : '?'}view=list`;
const renderTab = (search: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EuiProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={[`/knowledge/wiki${withList(search)}`]}>
            <WikiTab />
          </MemoryRouter>
        </I18nProvider>
      </EuiProvider>
    </QueryClientProvider>
  );

beforeEach(() => window.localStorage.clear());

// The Explore canvas draws on a 2D context jsdom does not have.
let getContextSpy: jest.SpyInstance;
beforeEach(() => {
  getContextSpy = jest
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(() => fakeContext().ctx as unknown as RenderingContext);
});
afterEach(() => getContextSpy.mockRestore());

describe('WikiTab: where Group by lives', () => {
  it('floats inside the Explore canvas, and nowhere else', () => {
    renderTab('?view=explore');
    const groupBy = screen.getAllByTestId('nightshiftKnowledgeGroupBy');
    expect(groupBy).toHaveLength(1);
    expect(screen.getByTestId('nightshiftExploreCanvas')).toContainElement(groupBy[0]);
  });

  it('is in the toolbar row above the list in list view, with no canvas', () => {
    renderTab('');
    const groupBy = screen.getAllByTestId('nightshiftKnowledgeGroupBy');
    expect(groupBy).toHaveLength(1);
    expect(screen.queryByTestId('nightshiftExploreCanvas')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftKnowledgeContent')).toContainElement(groupBy[0]);
  });

  it('opens old map links in Explore, keeping their grouping', () => {
    renderTab('?view=map&group=service');
    expect(screen.getByTestId('nightshiftExploreView')).toHaveAttribute('data-mode', 'explore');
    expect(screen.getByTestId('nightshiftKnowledgeView')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftKnowledgeViewMap')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftKnowledgeGroupBy')).toHaveTextContent('Service');
  });

  it('shows relationships in Explore, and keeps the chip and the canvas through full screen', () => {
    renderTab(`?view=explore&relationships=${encodeURIComponent(pageNodeId('wiki_runbook_a'))}`);
    expect(screen.getByTestId('nightshiftKnowledgeRelationshipsChip')).toHaveTextContent(
      'Relationships of: Shipping quote runbook'
    );
    const canvas = within(screen.getByTestId('nightshiftExploreCanvas')).getByRole('img');
    fireEvent.click(screen.getByTestId('nightshiftExploreFullScreen'));
    const layer = screen.getByTestId('nightshiftExploreFullScreenLayer');
    expect(screen.getByTestId('nightshiftKnowledgeRelationshipsChip')).toBeInTheDocument();
    expect(layer).toContainElement(screen.getByTestId('nightshiftKnowledgeMapToolbarContent'));
    expect(layer).toContainElement(screen.getByTestId('nightshiftExploreControls'));
    // The same canvas, moved, not re-created: zoom and highlights survive.
    expect(within(layer).getByRole('img')).toBe(canvas);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(within(screen.getByTestId('nightshiftExploreCanvas')).getByRole('img')).toBe(canvas);
  });
});
