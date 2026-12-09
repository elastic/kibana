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

const renderTab = (search: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EuiProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={[`/knowledge/wiki${search}`]}>
            <WikiTab />
          </MemoryRouter>
        </I18nProvider>
      </EuiProvider>
    </QueryClientProvider>
  );

beforeEach(() => window.localStorage.clear());

describe('WikiTab: where Group by lives', () => {
  it('floats inside the map canvas in map view, and nowhere else', () => {
    renderTab('?view=map');
    const groupBy = screen.getAllByTestId('nightshiftKnowledgeGroupBy');
    expect(groupBy).toHaveLength(1);
    expect(screen.getByTestId('nightshiftKnowledgeMap')).toContainElement(groupBy[0]);
    expect(
      within(screen.getByTestId('nightshiftKnowledgeContent')).queryByTestId(
        'nightshiftKnowledgeMapSlot'
      )
    ).toBeInTheDocument();
  });

  it('is in the toolbar row above the list in list view, with no map', () => {
    renderTab('');
    const groupBy = screen.getAllByTestId('nightshiftKnowledgeGroupBy');
    expect(groupBy).toHaveLength(1);
    expect(screen.queryByTestId('nightshiftKnowledgeMap')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftKnowledgeContent')).toContainElement(groupBy[0]);
  });

  it('keeps the relationships chip and the zoom when the map goes full screen and back', () => {
    renderTab(`?view=map&relationships=${encodeURIComponent(pageNodeId('wiki_runbook_a'))}`);
    expect(screen.getByTestId('nightshiftKnowledgeRelationshipsChip')).toHaveTextContent(
      'Relationships of: Shipping quote runbook'
    );
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeMapZoomIn'));
    const transform = () =>
      screen
        .getByRole('img', { name: /knowledge map/i })
        .querySelector('g')!
        .getAttribute('transform');
    const zoomed = transform();
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeMapFullScreen'));
    expect(screen.getByTestId('nightshiftKnowledgeRelationshipsChip')).toBeInTheDocument();
    // Group by stays inside the graph canvas, top-left, in full screen as in normal mode.
    const layer = screen.getByTestId('nightshiftKnowledgeMapFullScreenLayer');
    expect(layer).toContainElement(screen.getByTestId('nightshiftKnowledgeMapToolbarContent'));
    expect(
      within(screen.getByTestId('nightshiftKnowledgeMapGroupBy')).getByTestId(
        'nightshiftKnowledgeGroupBy'
      )
    ).toBeInTheDocument();
    expect(layer).toContainElement(screen.getByTestId('nightshiftKnowledgeMapGroupBy'));
    expect(transform()).toBe(zoomed);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByTestId('nightshiftKnowledgeRelationshipsChip')).toBeInTheDocument();
    expect(transform()).toBe(zoomed);
  });
});
