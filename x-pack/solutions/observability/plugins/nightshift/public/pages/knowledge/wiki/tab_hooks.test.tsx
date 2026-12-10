/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WikiTab } from './tab';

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
let mockWiki: { data?: { pages: unknown[] }; isLoading: boolean; isError: boolean } = {
  isLoading: false,
  isError: false,
};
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
  useWikiPages: () => mockWiki,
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
        {
          slug: 'cloud',
          name: 'Cloud',
          status: 'suggested',
          aliases: [],
          history: [],
          services: [],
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

const tree = () => (
  <QueryClientProvider client={new QueryClient()}>
    <EuiProvider>
      <I18nProvider>
        <MemoryRouter initialEntries={['/knowledge/wiki']}>
          <WikiTab />
        </MemoryRouter>
      </I18nProvider>
    </EuiProvider>
  </QueryClientProvider>
);

beforeEach(() => window.localStorage.clear());

/** React logs (and, in a render, throws) "Rendered more/fewer hooks" when hooks follow a return. */
describe('WikiTab: hooks run in the same order whatever the state', () => {
  let errors: jest.SpyInstance;
  beforeEach(() => {
    errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => errors.mockRestore());
  const hookErrors = () =>
    errors.mock.calls.filter((call) =>
      /Rendered (more|fewer) hooks|Rules of Hooks/i.test(String(call[0] ?? ''))
    );

  it('goes from loading to loaded without a hooks error', () => {
    mockWiki = { isLoading: true, isError: false };
    const view = render(tree());
    mockWiki = { data: { pages }, isLoading: false, isError: false };
    expect(() => view.rerender(tree())).not.toThrow();
    expect(screen.getByTestId('nightshiftWikiTab')).toBeInTheDocument();
    expect(hookErrors()).toHaveLength(0);
  });

  it('goes from loaded to an error and back without a hooks error', () => {
    mockWiki = { data: { pages }, isLoading: false, isError: false };
    const view = render(tree());
    mockWiki = { isLoading: false, isError: true };
    expect(() => view.rerender(tree())).not.toThrow();
    mockWiki = { data: { pages }, isLoading: false, isError: false };
    expect(() => view.rerender(tree())).not.toThrow();
    expect(hookErrors()).toHaveLength(0);
  });

  it('renders with no pages at all', () => {
    mockWiki = { data: { pages: [] }, isLoading: false, isError: false };
    expect(() => render(tree())).not.toThrow();
    expect(hookErrors()).toHaveLength(0);
  });
});
