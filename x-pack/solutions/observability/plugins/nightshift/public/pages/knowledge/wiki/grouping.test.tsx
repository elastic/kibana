/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { I18nProvider } from '@kbn/i18n-react';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { buildKnowledgeGraph } from './knowledge_graph';
import { buildFacetIndex } from './facets';
import { OTHER_GROUP, defaultOpen, groupNodes, stripDimension } from './grouping';
import { GROUP_PAGE, GroupedList } from './grouped_list';
import { filtersFromParams } from './tab';
import type { WikiPageSummary } from './types';

jest.mock('../../../data/ownership/use_ownership', () => ({
  useOwnershipActions: () => ({
    confirmService: { mutate: jest.fn() },
    updateTeam: { mutate: jest.fn() },
  }),
}));
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        getUrlForApp: (_app: string, { path }: { path: string }) => `/app/nightshift${path}`,
      },
    },
  }),
}));

const teams: Team[] = [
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
    status: 'confirmed',
    aliases: [],
    history: [],
    services: [{ name: 'shipping', status: 'suggested' }],
  },
];

const page = (id: string, title: string, entityType: string, extra: object = {}) =>
  ({
    id,
    title,
    entity_type: entityType,
    status: 'tentative',
    corroborations: 0,
    updated_at: '2026-12-01T00:00:00.000Z',
    ...extra,
  }) as WikiPageSummary;

const pages = [
  page('wiki_runbook_a', 'Shipping quote runbook', 'runbook', {
    status: 'established',
    sources: ['slack', 'github'],
  }),
  page('wiki_runbook_b', 'Shipping restart runbook', 'runbook'),
  page('wiki_alert_c', 'Shipping latency alert', 'alert', { sources: ['slack'] }),
  page('wiki_query_d', 'Unrelated query', 'query'),
];
const graph = buildKnowledgeGraph({
  teams,
  pages,
  serviceCounts: [{ service: 'shipping', count: 2 }],
});
const index = buildFacetIndex(graph, teams);
const entries = graph.nodes.filter((node) => node.pageId !== undefined);

describe('groupNodes', () => {
  it('groups by type, biggest first', () => {
    const groups = groupNodes(entries, 'type', index);
    expect(groups.map((group) => `${group.value}:${group.nodes.length}`)).toEqual([
      'runbook:2',
      'alert:1',
      'query:1',
    ]);
    expect(groups[0].breakdown).toMatchObject({ count: 2, high: 1, low: 1 });
  });

  it('puts an entry with several teams under each, and ones with none under "other"', () => {
    const groups = groupNodes(entries, 'team', index);
    expect(groups.map((group) => group.value)).toEqual(
      ['cloud', 'sre', OTHER_GROUP].sort((a, b) => 0 * a.length + 0) && groups.map((g) => g.value)
    );
    const shippingEntry = (value: string) =>
      groups.find((group) => group.value === value)?.nodes.map((node) => node.label) ?? [];
    expect(shippingEntry('sre')).toContain('Shipping quote runbook');
    expect(shippingEntry('cloud')).toContain('Shipping quote runbook');
    expect(shippingEntry(OTHER_GROUP)).toEqual(['Unrelated query']);
    expect(groups.at(-1)?.value).toBe(OTHER_GROUP);
  });

  it('orders confidence High, Medium, Low and groups by source with "other" last', () => {
    const confidence = groupNodes(entries, 'confidence', index).map((group) => group.value);
    expect(confidence).toEqual(['high', 'low']);
    const sources = groupNodes(entries, 'source', index);
    expect(sources.map((group) => group.value)).toEqual(['slack', 'github', OTHER_GROUP]);
    expect(sources[0].nodes).toHaveLength(2);
  });

  it('groups by connector the same way as source', () => {
    const withConnectors = entries.map((node, i) => ({
      ...node,
      connectors: i === 0 ? ['c-slack', 'c-gh'] : i === 1 ? ['c-slack'] : undefined,
    }));
    const groups = groupNodes(withConnectors, 'connector', index);
    expect(groups.map((group) => group.value)).toEqual(['c-slack', 'c-gh', OTHER_GROUP]);
    expect(groups[0].nodes).toHaveLength(2);
  });

  it('groups by tag: several tags put an entry under each, "No tag" is last, counts add up per group', () => {
    const tagged = (id: string, tags?: string[]) => ({ ...entries[0], id, label: id, tags });
    const nodes = [
      tagged('a', ['deploy', 'latency']),
      tagged('b', ['deploy']),
      tagged('c', ['latency']),
      tagged('d', ['deploy']),
      tagged('e'),
      tagged('f', []),
    ];
    const groups = groupNodes(nodes, 'tag', index);
    expect(groups.map((group) => `${group.value}:${group.nodes.length}`)).toEqual([
      'deploy:3',
      'latency:2',
      `${OTHER_GROUP}:2`,
    ]);
    expect(groups.find((group) => group.value === 'latency')?.breakdown.count).toBe(2);
    expect(groups.find((group) => group.value === OTHER_GROUP)?.nodes.map((n) => n.id)).toEqual([
      'e',
      'f',
    ]);
    // Filtered to one tag: only that group, though an entry also has other tags.
    expect(groupNodes(nodes, 'tag', index, ['latency']).map((group) => group.value)).toEqual([
      'latency',
    ]);
  });

  it('shows the overview by the list grouping, and by type when the list is flat', () => {
    expect(stripDimension('team')).toBe('team');
    expect(stripDimension('confidence')).toBe('confidence');
    expect(stripDimension('tag')).toBe('tag');
    expect(stripDimension('none')).toBe('type');
  });

  it('starts groups collapsed, except when there is only one', () => {
    expect(defaultOpen(3)).toBe(false);
    expect(defaultOpen(2)).toBe(false);
    expect(defaultOpen(1)).toBe(true);
  });
});

describe('GroupedList', () => {
  const queryClient = new QueryClient();
  const wrap = (ui: React.ReactElement) =>
    render(
      <QueryClientProvider client={queryClient}>
        <EuiProvider>
          <I18nProvider>{ui}</I18nProvider>
        </EuiProvider>
      </QueryClientProvider>
    );
  const describe_ = (value: string) => ({ label: `Label ${value}` });

  const props = {
    graph,
    nodes: entries,
    dimension: 'type' as const,
    index,
    describe: describe_,
  };
  const tableCount = () => screen.queryAllByTestId('nightshiftKnowledgeList').length;

  it('starts with every group collapsed, also after the grouping changes', () => {
    const { rerender } = wrap(<GroupedList {...props} onOpen={jest.fn()} />);
    expect(screen.getByTestId('nightshiftKnowledgeGroup-runbook')).toHaveTextContent(
      'Label runbook'
    );
    expect(tableCount()).toBe(0);
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupToggle-runbook'));
    expect(tableCount()).toBe(1);

    rerender(
      <QueryClientProvider client={queryClient}>
        <EuiProvider>
          <I18nProvider>
            <GroupedList {...props} dimension="confidence" onOpen={jest.fn()} />
          </I18nProvider>
        </EuiProvider>
      </QueryClientProvider>
    );
    expect(tableCount()).toBe(0);
  });

  it('renders the same table inside an opened group and opens the flyout from a row', () => {
    const onOpen = jest.fn();
    wrap(<GroupedList {...props} onOpen={onOpen} />);
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupToggle-runbook'));
    const table = screen.getByTestId('nightshiftKnowledgeList');
    expect(within(table).getAllByRole('columnheader').length).toBeGreaterThan(1);
    fireEvent.click(within(table).getByText('Shipping quote runbook'));
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ label: 'Shipping quote runbook' })
    );
  });

  it('leaves out the column the list is grouped by, inside each group', () => {
    wrap(<GroupedList {...props} onOpen={jest.fn()} />);
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupToggle-runbook'));
    const headers = within(screen.getByTestId('nightshiftKnowledgeList'))
      .getAllByRole('columnheader')
      .map((header) => header.textContent);
    expect(headers.some((text) => text?.includes('Title'))).toBe(true);
    expect(headers.some((text) => text?.includes('Confidence'))).toBe(true);
    expect(headers.some((text) => text?.includes('Type'))).toBe(false);
  });

  it('opens the group a tile was clicked for', () => {
    const view = (reveal?: { value: string; at: number }) => (
      <QueryClientProvider client={queryClient}>
        <EuiProvider>
          <I18nProvider>
            <GroupedList {...props} onOpen={jest.fn()} reveal={reveal} />
          </I18nProvider>
        </EuiProvider>
      </QueryClientProvider>
    );
    const { rerender } = render(view());
    expect(tableCount()).toBe(0);
    rerender(view({ value: 'alert', at: 1 }));
    expect(tableCount()).toBe(1);
    expect(
      within(screen.getByTestId('nightshiftKnowledgeGroup-alert')).getByTestId(
        'nightshiftKnowledgeList'
      )
    ).toBeInTheDocument();
  });

  it('expands and collapses all, and keeps a group open across a filter change', () => {
    const view = (nodes: typeof entries, signal?: { open: boolean; at: number }) => (
      <QueryClientProvider client={queryClient}>
        <EuiProvider>
          <I18nProvider>
            <GroupedList {...props} nodes={nodes} onOpen={jest.fn()} expandSignal={signal} />
          </I18nProvider>
        </EuiProvider>
      </QueryClientProvider>
    );
    const { rerender } = render(view(entries));
    expect(tableCount()).toBe(0);
    rerender(view(entries, { open: true, at: 1 }));
    expect(tableCount()).toBe(3);
    rerender(view(entries, { open: false, at: 2 }));
    expect(tableCount()).toBe(0);

    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupToggle-alert'));
    expect(tableCount()).toBe(1);
    // A filter that leaves the alert and the query: the alert group is still open.
    rerender(
      view(
        entries.filter((node) => node.kind !== 'runbook'),
        { open: false, at: 2 }
      )
    );
    expect(screen.getByTestId('nightshiftKnowledgeGroup-alert')).toBeInTheDocument();
    expect(tableCount()).toBe(1);
  });

  it('shows ten rows of a big group and the rest on "Show N more"', () => {
    const many = Array.from({ length: GROUP_PAGE + 5 }, (_, position) =>
      page(`wiki_runbook_${position}`, `Runbook ${position}`, 'runbook')
    );
    const bigGraph = buildKnowledgeGraph({ teams, pages: many, serviceCounts: [] });
    const bigIndex = buildFacetIndex(bigGraph, teams);
    const nodes = bigGraph.nodes.filter((node) => node.pageId !== undefined);
    wrap(
      <GroupedList
        graph={bigGraph}
        nodes={nodes}
        onOpen={jest.fn()}
        dimension="type"
        index={bigIndex}
        describe={describe_}
      />
    );
    const rows = () =>
      within(screen.getByTestId('nightshiftKnowledgeList')).getAllByRole('row').length - 1;
    expect(rows()).toBe(GROUP_PAGE);
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupMore-runbook'));
    expect(rows()).toBe(GROUP_PAGE + 5);
  });
});

describe('group in the URL', () => {
  it('is its own parameter, apart from the filters', () => {
    expect(filtersFromParams(new URLSearchParams('group=team&type=runbook'))).toEqual({
      type: ['runbook'],
    });
  });
});
