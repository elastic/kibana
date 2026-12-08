/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import {
  buildKnowledgeGraph,
  filterGraph,
  pageNodeId,
  serviceNodeId,
  teamNodeId,
} from './knowledge_graph';
import { NO_VALUE, buildFacetIndex, createFacets, createViewFacets } from './facets';
import { SearchPills } from './search_bar';
import { layoutKnowledgeGraph } from './graph_layout';
import { buildMapClusters } from './map_grouping';
import { KnowledgeMap } from './knowledge_map';
import { MAP_KEY_STORAGE } from './map_key';
import { KIND_ICONS } from './kind_style';
import { NodeHoverCard } from './node_hover_card';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  PINCH_CAP,
  PINCH_RATE,
  WHEEL_CAP,
  WHEEL_RATE,
  wheelPixels,
  wheelZoomFactor,
  zoomToward,
} from './map_zoom';
import {
  parseRelationshipLevel,
  relationshipCount,
  relationshipLabel,
  relationshipSet,
} from './relationships';
import { EvidenceSection } from './evidence_section';
import { TelemetryLine } from './telemetry_line';
import type { WikiPageSummary } from './types';

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { application: { getUrlForApp: () => '/x' } } }),
}));
jest.mock('../../../data/sandbox_connectors/use_fetch_sandbox_connectors', () => ({
  useFetchSandboxConnectors: () => ({ data: { connectors: [] } }),
}));
const mockServices = jest.fn();
jest.mock('../../../data/ownership/use_ownership_api', () => ({
  useOwnershipServices: () => mockServices(),
}));

const team = (slug: string, name: string, services: string[]) =>
  ({
    slug,
    name,
    status: 'confirmed',
    aliases: [],
    history: [],
    services: services.map((service) => ({ name: service, status: 'confirmed' })),
  }) as Team;
const teams = [team('sre', 'SRE', ['shipping']), team('cloud', 'Cloud', ['shipping', 'billing'])];
const page = (id: string, title: string, entityType: string) =>
  ({
    id,
    title,
    entity_type: entityType,
    status: 'tentative',
    corroborations: 0,
    updated_at: '2026-12-01T00:00:00.000Z',
  }) as WikiPageSummary;
const graph = buildKnowledgeGraph({
  teams,
  pages: [
    page('wiki_runbook_a', 'Shipping quote runbook', 'runbook'),
    page('wiki_alert_b', 'Shipping latency alert', 'alert'),
    page('wiki_query_c', 'Billing query', 'query'),
    page('wiki_glossary_d', 'Lonely glossary', 'glossary'),
  ],
  serviceCounts: [
    { service: 'shipping', count: 2 },
    { service: 'billing', count: 1 },
  ],
});
const index = buildFacetIndex(graph, teams);
const all = createFacets(graph, index, {}, { showEmpty: true }).matching;

describe('wheel zoom', () => {
  const wheel = (deltaY: number, extra: Partial<WheelEvent> = {}) => ({
    deltaY,
    deltaMode: 0,
    ctrlKey: false,
    ...extra,
  });

  it('is twice as fast as before: 0.003 per pixel, so one tick of 100 px is about 1.35x', () => {
    expect(WHEEL_RATE).toBeCloseTo(0.0015 * 2);
    expect(wheelZoomFactor(wheel(-100))).toBeCloseTo(Math.exp(0.3));
    expect(wheelZoomFactor(wheel(100))).toBeCloseTo(Math.exp(-0.3));
  });

  it('turns lines and pages into pixels', () => {
    expect(wheelPixels(wheel(3, { deltaMode: 1 }))).toBe(48);
    expect(wheelPixels(wheel(1, { deltaMode: 2 }), 600)).toBe(600);
    expect(wheelZoomFactor(wheel(-3, { deltaMode: 1 }))).toBeCloseTo(Math.exp(48 * WHEEL_RATE));
  });

  it('caps the change in one event, and pinch has its own gentler cap and rate', () => {
    expect(wheelZoomFactor(wheel(-5000))).toBeCloseTo(Math.exp(WHEEL_CAP * WHEEL_RATE));
    expect(wheelZoomFactor(wheel(5000))).toBeCloseTo(Math.exp(-WHEEL_CAP * WHEEL_RATE));
    expect(wheelZoomFactor(wheel(-5000, { ctrlKey: true }))).toBeCloseTo(
      Math.exp(PINCH_CAP * PINCH_RATE)
    );
    expect(PINCH_CAP * PINCH_RATE).toBeLessThan(WHEEL_CAP * WHEEL_RATE);
  });

  it('zooms toward the pointer and keeps the limits', () => {
    const start = { x: 40, y: 20, k: 1 };
    const next = zoomToward(start, 2, 300, 200);
    // The point under the pointer stays under it.
    expect((300 - start.x) / start.k).toBeCloseTo((300 - next.x) / next.k);
    expect((200 - start.y) / start.k).toBeCloseTo((200 - next.y) / next.k);
    expect(zoomToward({ x: 0, y: 0, k: 5 }, 10, 0, 0).k).toBe(MAX_ZOOM);
    expect(zoomToward({ x: 0, y: 0, k: 0.2 }, 0.01, 0, 0).k).toBe(MIN_ZOOM);
  });
});

describe('relationships', () => {
  const runbook = pageNodeId('wiki_runbook_a');
  it('is the entry and what it is directly connected to, then one more level', () => {
    const one = relationshipSet(graph, runbook, 1);
    expect(one.has(runbook)).toBe(true);
    for (const id of graph.neighbours.get(runbook) ?? []) {
      expect(one.has(id)).toBe(true);
    }
    expect(one.has(pageNodeId('wiki_query_c'))).toBe(false);
    // Billing query links to billing, which the shipping runbook's team also owns.
    const two = relationshipSet(graph, runbook, 2);
    expect(two.size).toBeGreaterThan(one.size);
    expect(two.has(pageNodeId('wiki_glossary_d'))).toBe(false);
  });

  it('counts relationships, so the link can be dimmed when there are none', () => {
    expect(relationshipCount(graph, runbook)).toBeGreaterThan(0);
    expect(relationshipCount(graph, pageNodeId('wiki_glossary_d'))).toBe(0);
    expect(relationshipSet(graph, 'missing', 2).size).toBe(0);
  });

  it('reads the level from the URL, one or two, and labels links by what they say', () => {
    expect(parseRelationshipLevel(null)).toBe(1);
    expect(parseRelationshipLevel('2')).toBe(2);
    expect(parseRelationshipLevel('3')).toBe(1);
    const owns = graph.edges.find((edge) => edge.kind === 'owns')!;
    expect(relationshipLabel(owns)).toBe('owns');
    const mentions = graph.edges.find((edge) => edge.kind === 'mentions')!;
    expect(relationshipLabel(mentions)).toMatch(/title|text/);
  });
});

describe('map grouping', () => {
  it('relabels the clusters with the grouping: teams, then types', () => {
    const byTeam = buildMapClusters(all, 'team', index);
    expect(byTeam.clusters.map(({ value }) => value)).toEqual(
      expect.arrayContaining(['sre', 'cloud', NO_VALUE])
    );
    expect(byTeam.clusters.at(-1)?.value).toBe(NO_VALUE);
    const byType = buildMapClusters(all, 'type', index);
    expect(byType.clusters.map(({ value }) => value)).toEqual(
      expect.arrayContaining(['team', 'service', 'runbook', 'alert', 'query', 'glossary'])
    );
  });

  it('gives each cluster the entry count the list shows, and a node with no value goes to the fallback', () => {
    const byTeam = buildMapClusters(all, 'team', index);
    const sre = byTeam.clusters.find(({ value }) => value === 'sre')!;
    expect(sre.count).toBe(
      all.filter((node) => (index.teamsOf.get(node.id) ?? []).includes('sre')).length
    );
    expect(byTeam.grouping.assign.get(pageNodeId('wiki_glossary_d'))).toBe(NO_VALUE);
  });

  it('puts a node with several teams in the first group and links it faintly to the others', () => {
    const byTeam = buildMapClusters(all, 'team', index);
    const shipping = serviceNodeId('shipping');
    expect(byTeam.alsoIn.get(shipping)).toHaveLength(1);
    expect(
      [byTeam.grouping.assign.get(shipping), ...(byTeam.alsoIn.get(shipping) ?? [])].sort()
    ).toEqual(['cloud', 'sre']);
  });

  it('makes only the selected clusters when a filter is set on the grouped field', () => {
    const matching = createFacets(graph, index, { team: ['sre'] }, { showEmpty: true }).matching;
    const clusters = buildMapClusters(matching, 'team', index, ['sre']);
    expect(clusters.clusters.map(({ value }) => value)).toEqual(['sre']);
    expect(clusters.alsoIn.size).toBe(0);
  });

  it('uses a team node as the hub of its cluster', () => {
    expect(buildMapClusters(all, 'team', index).grouping.hubs?.get('sre')).toBe(teamNodeId('sre'));
    expect(buildMapClusters(all, 'type', index).grouping.hubs?.size).toBe(0);
  });
});

describe('KnowledgeMap', () => {
  beforeEach(() => window.localStorage.clear());
  const clusters = buildMapClusters(all, 'team', index);
  const labels = new Map(
    clusters.clusters.map(({ value, count }) => [
      value,
      { label: value === NO_VALUE ? 'No team' : value.toUpperCase(), count, kind: 'team' as const },
    ])
  );
  const renderMap = (props: Partial<React.ComponentProps<typeof KnowledgeMap>> = {}) => {
    const onClusterClick = jest.fn();
    const onToggleType = jest.fn();
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <EuiProvider>
          <I18nProvider>
            <KnowledgeMap
              graph={graph}
              layout={layoutKnowledgeGraph(graph, clusters.grouping)}
              hidden={new Set()}
              onSelect={jest.fn()}
              height={500}
              showClusters
              clusterInfo={{ labels, groupingLabel: 'teams', onClusterClick }}
              alsoIn={clusters.alsoIn}
              activeTypes={[]}
              onToggleType={onToggleType}
              {...props}
            />
          </I18nProvider>
        </EuiProvider>
      </QueryClientProvider>
    );
    return { ...view, onClusterClick, onToggleType };
  };

  it('labels clusters with the real value and the entry count, "No team" for none, and clicking one filters', () => {
    const { onClusterClick } = renderMap();
    const sre = screen.getByTestId('nightshiftKnowledgeMapCluster-sre');
    expect(sre).toHaveTextContent(/^SRE · \d+$/);
    expect(screen.getByTestId(`nightshiftKnowledgeMapCluster-${NO_VALUE}`)).toHaveTextContent(
      /^No team · \d+$/
    );
    expect(screen.queryByText('Other knowledge')).not.toBeInTheDocument();
    fireEvent.pointerUp(sre);
    expect(onClusterClick).toHaveBeenCalledWith('sre');
    fireEvent.keyDown(sre, { key: 'Enter' });
    expect(onClusterClick).toHaveBeenCalledTimes(2);
  });

  it('draws no clusters when not grouped, and says so in the key', () => {
    renderMap({ showClusters: false, clusterInfo: undefined, alsoIn: undefined });
    expect(screen.queryByTestId(`nightshiftKnowledgeMapCluster-sre`)).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftKnowledgeMapKey')).toHaveTextContent('Not grouped');
  });

  it('draws faint links to the other groups of a node', () => {
    renderMap();
    expect(screen.getByTestId('nightshiftKnowledgeMapAlsoIn').querySelectorAll('line').length).toBe(
      [...clusters.alsoIn.values()].flat().length
    );
  });

  it('gives every node a type icon from the shared mapping, one shape for all', () => {
    const { container } = renderMap({ layout: layoutKnowledgeGraph(graph, clusters.grouping) });
    const kinds = new Set(graph.nodes.map((node) => node.kind));
    // Far out the nodes are dots; icons are drawn once the nodes are big enough on screen.
    const nodes = container.querySelectorAll('[data-node-id]');
    expect(nodes.length).toBe(graph.nodes.length);
    for (const node of nodes) {
      expect(node.querySelectorAll('circle').length).toBeGreaterThan(0);
      expect(node.querySelector('polygon')).toBeNull();
    }
    for (const kind of kinds) {
      expect(KIND_ICONS[kind]).toBeTruthy();
    }
  });

  it('lists the types present with their counts, names the grouping and filters on a click', () => {
    const { onToggleType } = renderMap({ activeTypes: ['runbook'] });
    const key = screen.getByTestId('nightshiftKnowledgeMapKey');
    expect(screen.getByTestId('nightshiftKnowledgeMapKeyType-runbook')).toHaveTextContent(
      'Runbooks1'
    );
    expect(screen.getByTestId('nightshiftKnowledgeMapKeyType-runbook')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.queryByTestId('nightshiftKnowledgeMapKeyType-dashboard')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftKnowledgeMapKeyGrouping')).toHaveTextContent(
      'Clusters = teams'
    );
    expect(key).toHaveTextContent('dashed outline = low');
    expect(key).toHaveTextContent('dashed line = not confirmed yet');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeMapKeyType-alert'));
    expect(onToggleType).toHaveBeenCalledWith('alert');
  });

  it('follows the filters: only the types in the map are listed', () => {
    const filtered = filterGraph(graph, (node) => node.kind === 'alert');
    renderMap({ graph: filtered, layout: layoutKnowledgeGraph(filtered, clusters.grouping) });
    expect(screen.getByTestId('nightshiftKnowledgeMapKeyType-alert')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftKnowledgeMapKeyType-runbook')).not.toBeInTheDocument();
  });

  it('is open the first time, collapses, and remembers', () => {
    const { unmount } = renderMap();
    expect(screen.getByTestId('nightshiftKnowledgeMapKeyType-alert')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeMapKeyToggle'));
    expect(screen.queryByTestId('nightshiftKnowledgeMapKeyType-alert')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(MAP_KEY_STORAGE)).toBe('closed');
    unmount();
    renderMap();
    expect(screen.queryByTestId('nightshiftKnowledgeMapKeyType-alert')).not.toBeInTheDocument();
  });

  it('draws the entry in the middle larger and outlined, with each link named', () => {
    const centre = pageNodeId('wiki_runbook_a');
    const ids = relationshipSet(graph, centre, 1);
    const sub = filterGraph(graph, (node) => ids.has(node.id));
    const labelled = new Map(sub.edges.map((edge) => [edge.id, relationshipLabel(edge)]));
    renderMap({
      graph: sub,
      layout: layoutKnowledgeGraph(sub),
      centerId: centre,
      edgeLabels: labelled,
      clusterInfo: undefined,
      alsoIn: undefined,
    });
    expect(screen.getByTestId('nightshiftKnowledgeMapCenter')).toBeInTheDocument();
    expect(screen.getAllByTestId(/nightshiftKnowledgeMapEdgeLabel-/).length).toBe(labelled.size);
  });

  it('the hover card can filter by the entry and open its relationships, dimmed when there are none', () => {
    jest.useFakeTimers();
    const onShowRelationships = jest.fn();
    const toggle = jest.fn();
    renderMap({
      renderHoverCard: (node) => (
        <NodeHoverCard
          graph={graph}
          node={node}
          onShowRelationships={onShowRelationships}
          entryFilter={{ isActive: () => false, toggle }}
        />
      ),
    });
    const lonely = `nightshiftKnowledgeMapNode-${pageNodeId('wiki_glossary_d')}`;
    fireEvent.focus(screen.getByTestId(lonely));
    act(() => {
      jest.advanceTimersByTime(200);
    });
    expect(screen.getByTestId('nightshiftKnowledgeHoverRelationships')).toBeDisabled();
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeHoverFilter'));
    expect(toggle).toHaveBeenCalledWith(expect.objectContaining({ label: 'Lonely glossary' }));
    fireEvent.blur(screen.getByTestId(lonely));
    act(() => {
      jest.advanceTimersByTime(100);
    });
    fireEvent.focus(
      screen.getByTestId(`nightshiftKnowledgeMapNode-${pageNodeId('wiki_runbook_a')}`)
    );
    act(() => {
      jest.advanceTimersByTime(200);
    });
    expect(screen.getByTestId('nightshiftKnowledgeHoverRelationships')).toBeEnabled();
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeHoverRelationships'));
    expect(onShowRelationships).toHaveBeenCalled();
    jest.useRealTimers();
  });
});

describe('leftovers', () => {
  const wrap = (ui: React.ReactElement) =>
    render(
      <EuiProvider>
        <I18nProvider>{ui}</I18nProvider>
      </EuiProvider>
    );

  it('shows when a service was last seen in telemetry, or that it was not', () => {
    mockServices.mockReturnValue({
      isLoading: false,
      data: {
        services: [{ name: 'shipping', seen_in_data: { last_seen: '2026-12-07T00:00:00.000Z' } }],
      },
    });
    const { unmount } = wrap(<TelemetryLine service="Shipping" />);
    expect(screen.getByTestId('nightshiftKnowledgeTelemetry')).toHaveTextContent(
      'Seen in telemetry'
    );
    unmount();
    wrap(<TelemetryLine service="billing" />);
    expect(screen.getByTestId('nightshiftKnowledgeTelemetry')).toHaveTextContent(
      'Not seen in telemetry'
    );
  });

  it('shows nothing while the services load', () => {
    mockServices.mockReturnValue({ isLoading: true, data: undefined });
    wrap(<TelemetryLine service="shipping" />);
    expect(screen.queryByTestId('nightshiftKnowledgeTelemetry')).not.toBeInTheDocument();
  });

  it('puts a filter icon on each evidence row that filters by its source', () => {
    const toggle = jest.fn();
    wrap(
      <EvidenceSection
        sources={['slack']}
        evidence={[{ source: 'rootly', label: 'Rootly service' }]}
        filters={{ isActive: (_key, value) => value === 'slack', toggle }}
      />
    );
    fireEvent.click(screen.getByText('Evidence'));
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeEvidenceFilter-rootly'));
    expect(toggle).toHaveBeenCalledWith('source', 'rootly');
    expect(screen.getByTestId('nightshiftKnowledgeEvidenceFilter-slack')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });
});

describe('the relationships view while other filters are on', () => {
  const runbook = pageNodeId('wiki_runbook_a');
  const withTeams = (id: string) => (index.teamsOf.get(id) ?? []).map(teamNodeId);
  const set = relationshipSet(graph, runbook, 1, withTeams);
  const scope = { showEmpty: true };
  const typeFilter = { type: ['runbook'] };

  it('lists the neighbours even with a type filter on, which would otherwise leave only the entry', () => {
    const filtered = createViewFacets(graph, index, typeFilter, scope, {});
    expect(filtered.matching.every((node) => node.kind === 'runbook')).toBe(true);
    const viewing = createViewFacets(graph, index, typeFilter, scope, {}, set);
    expect(new Set(viewing.matching.map((node) => node.id))).toEqual(set);
    const kinds = new Set(viewing.matching.map((node) => node.kind));
    expect(kinds.has('service')).toBe(true);
    expect(kinds.has('team')).toBe(true);
    expect(kinds.size).toBeGreaterThan(1);
  });

  it('adds the neighbours of neighbours at level two, still ignoring the filters', () => {
    const two = relationshipSet(graph, runbook, 2, withTeams);
    const viewing = createViewFacets(graph, index, typeFilter, scope, {}, two);
    expect(new Set(viewing.matching.map((node) => node.id))).toEqual(two);
    expect(two.size).toBeGreaterThan(set.size);
  });

  it('gives the filter panel counts and the stats the relationships set', () => {
    const viewing = createViewFacets(graph, index, typeFilter, scope, {}, set);
    const counts = viewing.countsFor('type');
    expect([...counts.values()].reduce((sum, count) => sum + count, 0)).toBe(set.size);
    expect(counts.get('service')).toBeGreaterThan(0);
  });

  it('restores the filtered list when the relationships chip is removed', () => {
    const before = createViewFacets(graph, index, typeFilter, scope, {}).matching.map((n) => n.id);
    createViewFacets(graph, index, typeFilter, scope, {}, set);
    const after = createViewFacets(graph, index, typeFilter, scope, {}, undefined).matching.map(
      (n) => n.id
    );
    expect(after).toEqual(before);
    expect(after).toEqual([runbook]);
  });

  it('groups the relationships set by source or type into real clusters, not one stray label', () => {
    const matching = createViewFacets(graph, index, typeFilter, scope, {}, set).matching;
    const byType = buildMapClusters(matching, 'type', index, []);
    expect(byType.clusters.length).toBeGreaterThan(1);
    expect(byType.clusters.map(({ value }) => value)).toEqual(
      expect.arrayContaining(['runbook', 'service', 'team'])
    );
    const bySource = buildMapClusters(matching, 'source', index, []);
    // Teams and services carry no source: they are "No source", a real group, beside the rest.
    expect(bySource.clusters.map(({ value }) => value)).toContain(NO_VALUE);
    expect(bySource.clusters.reduce((sum, { count }) => sum + count, 0)).toBe(matching.length);
  });
});

describe('paused filter pills', () => {
  const vocabulary = new Map();
  const renderPills = (paused: boolean) =>
    render(
      <EuiProvider>
        <I18nProvider>
          <SearchPills
            filters={{ type: ['runbook'] }}
            vocabulary={vocabulary}
            countWith={() => 1}
            labelOf={(_key, value) => value}
            iconOf={() => ({})}
            onChange={jest.fn()}
            paused={paused}
          />
        </I18nProvider>
      </EuiProvider>
    );

  it('keeps the pills visible, muted and not removable, with a note, while paused', () => {
    renderPills(true);
    expect(screen.getByTestId('nightshiftKnowledgePill-type-runbook')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftKnowledgePausedNote')).toHaveTextContent(
      'Paused while viewing relationships'
    );
    expect(screen.getByTestId('nightshiftKnowledgeSearch').querySelector('input')).toBeDisabled();
    expect(screen.queryByTestId('comboBoxClearButton')).not.toBeInTheDocument();
  });

  it('is an ordinary search bar when not paused', () => {
    renderPills(false);
    expect(screen.queryByTestId('nightshiftKnowledgePausedNote')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftKnowledgeSearch').querySelector('input')).toBeEnabled();
  });
});
