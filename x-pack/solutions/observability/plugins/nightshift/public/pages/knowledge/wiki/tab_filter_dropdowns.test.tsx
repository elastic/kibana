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
    sources: ['slack', 'pagerduty'],
    updated_at: '2026-12-01T00:00:00.000Z',
  },
  {
    id: 'wiki_alert_b',
    title: 'Shipping latency alert',
    entity_type: 'alert',
    status: 'tentative',
    corroborations: 0,
    sources: ['slack'],
    updated_at: '2026-12-01T00:00:00.000Z',
  },
  {
    id: 'wiki_es_name',
    title: 'Customer 0 runbook',
    entity_type: 'runbook',
    status: 'tentative',
    corroborations: 0,
    sources: ['customer-0'],
    updated_at: '2026-12-01T00:00:00.000Z',
  },
  {
    id: 'wiki_es_id',
    title: 'Customer 0 alert',
    entity_type: 'alert',
    status: 'tentative',
    corroborations: 0,
    // Tagged with connector id (tool calls); still counts for the customer-0 row.
    sources: ['c-es'],
    updated_at: '2026-12-01T00:00:00.000Z',
  },
  {
    id: 'wiki_es_other',
    title: 'Otel demo note',
    entity_type: 'runbook',
    status: 'tentative',
    corroborations: 0,
    sources: ['my-otel-demo-cluster'],
    updated_at: '2026-12-01T00:00:00.000Z',
  },
];
// The option actions have their own tests; they need the ownership API these tests replace.
jest.mock('../../ownership/option_actions', () => ({ OptionActions: () => null }));
const mockRescan = jest.fn();
let mockConnected: Array<{
  key: string;
  filterValue: string;
  name?: string;
  scanSource?: string;
  connectorId?: string;
}> = [];
let mockRunning: string[] = [];
jest.mock('./use_source_rescan', () => ({
  WIKI_SCAN_REFETCH_MS: 2500,
  useSourceRescan: () => ({
    sources: mockConnected,
    runningIds: new Set<string>(mockRunning),
    isScanning: (row: { key: string }) => mockRunning.includes(row.key),
    rescan: mockRescan,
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

const renderTab = (search: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EuiProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={[`/knowledge/wiki${search}`]}>
            <WikiTab />
            <LocationProbe />
          </MemoryRouter>
        </I18nProvider>
      </EuiProvider>
    </QueryClientProvider>
  );

let search = '';
const LocationProbe = () => {
  const location = useLocation();
  search = location.search;
  return null;
};

beforeEach(() => {
  window.localStorage.clear();
  mockRescan.mockClear();
  mockConnected = [];
  mockRunning = [];
});

// The Explore canvas draws on a 2D context jsdom does not have.
let getContextSpy: jest.SpyInstance;
beforeEach(() => {
  getContextSpy = jest
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(() => fakeContext().ctx as unknown as RenderingContext);
});
afterEach(() => getContextSpy.mockRestore());

describe('WikiTab: Explore in full screen', () => {
  it('has search, the dropdowns and the strip in the toolbar; Group by and Colour by stay on the canvas', () => {
    renderTab('?view=explore');
    fireEvent.click(screen.getByTestId('nightshiftExploreFullScreen'));
    expect(search).toContain('fullscreen=1');
    const layer = screen.getByTestId('nightshiftExploreFullScreenLayer');
    const toolbar = within(layer).getByTestId('nightshiftKnowledgeMapToolbarContent');
    expect(within(toolbar).getByTestId('nightshiftKnowledgeSearch')).toBeInTheDocument();
    expect(within(toolbar).getByTestId('nightshiftWikiFilter-team')).toBeInTheDocument();
    expect(within(toolbar).getByTestId('nightshiftWikiFilter-service')).toBeInTheDocument();
    expect(within(toolbar).getByTestId('nightshiftWikiFilter-source')).toBeInTheDocument();
    expect(within(toolbar).getByTestId('nightshiftWikiFilter-connector')).toBeInTheDocument();
    expect(within(toolbar).getByTestId('nightshiftWikiFilter-learnedIn')).toBeInTheDocument();
    // Not duplicated: Group by and Colour by are the canvas's own, top-left, as in normal mode.
    expect(within(toolbar).queryByTestId('nightshiftKnowledgeGroupBy')).not.toBeInTheDocument();
    const canvasControls = within(layer).getByTestId('nightshiftExploreControls');
    expect(within(canvasControls).getByTestId('nightshiftKnowledgeGroupBy')).toBeInTheDocument();
    expect(
      within(canvasControls).getByTestId('nightshiftKnowledgeMapColourBy')
    ).toBeInTheDocument();
    const strip = within(toolbar).getByTestId('nightshiftKnowledgeStats');
    expect(within(strip).getByTestId('nightshiftKnowledgeStat-entries')).toBeInTheDocument();
    // The zoom controls, fit and the slim type rail are there too.
    for (const id of [
      'nightshiftExploreZoomIn',
      'nightshiftExploreZoomOut',
      'nightshiftExploreFit',
      'nightshiftExploreRail',
    ]) {
      expect(within(layer).getByTestId(id)).toBeInTheDocument();
    }
  });

  it('stays in full screen when group by, colour by, a chip, a dropdown or the rail changes', () => {
    renderTab('?view=explore');
    fireEvent.click(screen.getByTestId('nightshiftExploreFullScreen'));
    const inFullScreen = () =>
      expect(screen.getByTestId('nightshiftExploreFullScreenLayer')).toBeInTheDocument();
    inFullScreen();
    const layer = () => screen.getByTestId('nightshiftExploreFullScreenLayer');
    fireEvent.click(within(layer()).getByTestId('nightshiftKnowledgeGroupBy'));
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupByOption-service'));
    expect(search).toContain('group=service');
    inFullScreen();
    fireEvent.click(within(layer()).getByTestId('nightshiftKnowledgeMapColourBy'));
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeMapColourByOption-confidence'));
    inFullScreen();
    fireEvent.click(within(layer()).getAllByTestId(/nightshiftKnowledgeTypeChip-/)[0]);
    inFullScreen();
    fireEvent.click(within(layer()).getByTestId('nightshiftWikiFilter-team'));
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-teamOption-sre'));
    expect(search).toContain('teamFilter=sre');
    inFullScreen();
    fireEvent.click(within(layer()).getAllByTestId(/nightshiftExploreKind-/)[0]);
    inFullScreen();
  });

  it('leaves with Escape or the button, back to the same view', () => {
    renderTab('?view=explore&fullscreen=1');
    expect(screen.getByTestId('nightshiftExploreFullScreenLayer')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('nightshiftExploreFullScreenLayer')).not.toBeInTheDocument();
    expect(new URLSearchParams(search).get('view')).toBe('explore');
    fireEvent.click(screen.getByTestId('nightshiftExploreFullScreen'));
    expect(screen.getByTestId('nightshiftExploreFullScreenLayer')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftExploreFullScreen'));
    expect(screen.queryByTestId('nightshiftExploreFullScreenLayer')).not.toBeInTheDocument();
  });
});

describe('WikiTab: Team and Service dropdowns', () => {
  it('leave no left filter pane: no panel, rail, collapse control or Filters button', () => {
    renderTab('?teamFilter=sre');
    for (const id of [
      'nightshiftKnowledgeSidebar',
      'nightshiftKnowledgeRail',
      'nightshiftKnowledgeSidebarCollapse',
      'nightshiftKnowledgeFiltersButton',
      'nightshiftKnowledgeFilterSection-type',
    ]) {
      expect(screen.queryByTestId(id)).not.toBeInTheDocument();
    }
    expect(screen.getByTestId('nightshiftWikiFilter-team')).toHaveTextContent('Team: SRE');
  });

  it('put Source then Connector after Team and Service', () => {
    renderTab('');
    const group = screen.getByTestId('nightshiftWikiFilters');
    const ids = within(group)
      .getAllByTestId(/^nightshiftWikiFilter-(team|service|source|connector)$/)
      .map((el) => el.getAttribute('data-test-subj'));
    expect(ids).toEqual([
      'nightshiftWikiFilter-team',
      'nightshiftWikiFilter-service',
      'nightshiftWikiFilter-source',
      'nightshiftWikiFilter-connector',
    ]);
    expect(screen.getByTestId('nightshiftWikiFilter-source')).toHaveTextContent('Source: Any');
    expect(screen.getByTestId('nightshiftWikiFilter-connector')).toHaveTextContent(
      'Connector: Any'
    );
  });

  it('filter by source brand, with counts, and set the source URL param', () => {
    renderTab('');
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-source'));
    expect(screen.getByTestId('nightshiftWikiFilter-sourceOption-slack')).toHaveTextContent('2');
    expect(screen.getByTestId('nightshiftWikiFilter-sourceOption-pagerduty')).toHaveTextContent(
      '1'
    );
    // Connector names are not Source brands.
    expect(
      screen.queryByTestId('nightshiftWikiFilter-sourceOption-customer-0')
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-sourceOption-pagerduty'));
    expect(new URLSearchParams(search).get('source')).toBe('pagerduty');
  });

  it('list one Connector row per connected instance with its own count', () => {
    mockConnected = [
      {
        key: 'elasticsearch',
        filterValue: 'data',
        name: 'Elasticsearch data',
        scanSource: 'elasticsearch',
        connectorId: 'data',
      },
      {
        key: 'c-es',
        filterValue: 'c-es',
        name: 'customer-0',
        scanSource: 'elasticsearch',
        connectorId: 'c-es',
      },
      {
        key: 'c-es2',
        filterValue: 'c-es2',
        name: 'my-otel-demo-cluster',
        scanSource: 'elasticsearch',
        connectorId: 'c-es2',
      },
      { key: 'c-slack', filterValue: 'slack', name: 'Slack', connectorId: 'c-slack' },
    ];
    renderTab('');
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-connector'));
    expect(
      screen.getByTestId('nightshiftWikiFilter-connectorOption-elasticsearch')
    ).toHaveTextContent('0');
    // Name-tagged + id-tagged pages both count for customer-0; the other ES connector is separate.
    expect(screen.getByTestId('nightshiftWikiFilter-connectorOption-c-es')).toHaveTextContent('2');
    expect(screen.getByTestId('nightshiftWikiFilter-connectorOption-c-es2')).toHaveTextContent('1');
    expect(screen.getByTestId('nightshiftWikiFilter-connectorOption-c-slack')).toHaveTextContent(
      '2'
    );
    // Covered by the connector rows: no entry-only duplicates for those tags.
    expect(
      screen.queryByTestId('nightshiftWikiFilter-connectorOption-customer-0')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('nightshiftWikiFilter-connectorOption-my-otel-demo-cluster')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('nightshiftWikiFilter-connectorOption-slack')
    ).not.toBeInTheDocument();
    // pagerduty is only on entries, not a connected connector here.
    expect(
      screen.getByTestId('nightshiftWikiFilter-connectorOption-pagerduty')
    ).toHaveTextContent('1');
  });

  it('ticking a connector row filters by that connector only, not its siblings', () => {
    mockConnected = [
      {
        key: 'c-es',
        filterValue: 'c-es',
        name: 'customer-0',
        scanSource: 'elasticsearch',
        connectorId: 'c-es',
      },
      {
        key: 'c-es2',
        filterValue: 'c-es2',
        name: 'my-otel-demo-cluster',
        scanSource: 'elasticsearch',
        connectorId: 'c-es2',
      },
    ];
    renderTab('');
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-connector'));
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-connectorOption-c-es'));
    expect(new URLSearchParams(search).get('connector')).toBe('c-es');
    expect(screen.getByTestId('nightshiftWikiFilter-connectorOption-c-es')).toHaveAttribute(
      'aria-checked',
      'true'
    );
    expect(screen.getByTestId('nightshiftWikiFilter-connectorOption-c-es2')).toHaveAttribute(
      'aria-checked',
      'false'
    );
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-connectorOption-c-es'));
    expect(new URLSearchParams(search).get('connector')).toBeNull();
  });

  it('every scannable Connector row has Rescan, which scans that connector and sets the filter', () => {
    mockConnected = [
      {
        key: 'c-gh',
        filterValue: 'c-gh',
        name: 'GitHub',
        scanSource: 'github',
        connectorId: 'c-gh',
      },
      {
        key: 'c-es',
        filterValue: 'c-es',
        name: 'customer-0',
        scanSource: 'elasticsearch',
        connectorId: 'c-es',
      },
      { key: 'c-slack', filterValue: 'slack', name: 'Slack', connectorId: 'c-slack' },
    ];
    renderTab('?connector=slack');
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-connector'));
    const buttons = screen.getAllByTestId('nightshiftWikiSourceRescan');
    expect(buttons).toHaveLength(2);
    fireEvent.click(
      within(screen.getByTestId('nightshiftWikiFilter-connectorOption-c-es')).getByTestId(
        'nightshiftWikiSourceRescan'
      )
    );
    expect(mockRescan).toHaveBeenCalledWith(mockConnected[1], 'customer-0');
    expect(new URLSearchParams(search).get('connector')).toBe('c-es');
  });

  it('shows a spinner instead of Rescan on the Connector row that scans', () => {
    mockConnected = [
      {
        key: 'c-gh',
        filterValue: 'c-gh',
        name: 'GitHub',
        scanSource: 'github',
        connectorId: 'c-gh',
      },
    ];
    mockRunning = ['c-gh'];
    renderTab('');
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-connector'));
    expect(screen.getByTestId('nightshiftWikiSourceScanning')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftWikiSourceRescan')).not.toBeInTheDocument();
  });

  it('show a source brand picked from the URL', () => {
    renderTab('?source=slack');
    expect(screen.getByTestId('nightshiftWikiFilter-source')).toHaveTextContent('Source: slack');
  });

  it('filter by confidence from the strip segments', () => {
    renderTab('');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeConfidenceSegment-low'));
    expect(new URLSearchParams(search).get('confidence')).toBe('low');
  });

  it('sit by the search as Team: Any and Service: Any', () => {
    renderTab('');
    expect(screen.getByTestId('nightshiftWikiFilter-team')).toHaveTextContent('Team: Any');
    expect(screen.getByTestId('nightshiftWikiFilter-service')).toHaveTextContent('Service: Any');
  });

  it('list teams flat with state marks, and drive the same teamFilter param', () => {
    renderTab('');
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-team'));
    expect(
      screen.queryByTestId('nightshiftWikiFilter-teamGroup-active')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('nightshiftWikiFilter-teamGroup-suggested')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftWikiFilter-teamMark-cloud')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftWikiFilter-teamOption-cloud'));
    expect(new URLSearchParams(search).get('teamFilter')).toBe('cloud');
  });

  it('show a team picked from the URL, so the panel and the dropdown agree', () => {
    renderTab('?teamFilter=sre');
    expect(screen.getByTestId('nightshiftWikiFilter-team')).toHaveTextContent('Team: SRE');
  });
});
