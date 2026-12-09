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
  memoryNodeId,
  pageNodeId,
  serviceNodeId,
  teamNodeId,
} from './knowledge_graph';
import { layoutKnowledgeGraph } from './graph_layout';
import { CARD_LEAVE_DELAY, KnowledgeMap } from './knowledge_map';
import { HOVER_DELAY, NodeHoverCard, buildHoverCard } from './node_hover_card';
import type { WikiPageSummary } from './types';

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { application: { getUrlForApp: () => '/x' } } }),
}));
jest.mock('../../../data/sandbox_connectors/use_fetch_sandbox_connectors', () => ({
  useFetchSandboxConnectors: () => ({ data: { connectors: [] } }),
}));

const teams: Team[] = [
  {
    slug: 'sre',
    name: 'SRE',
    status: 'confirmed',
    aliases: [],
    history: [],
    services: [
      { name: 'shipping', status: 'confirmed' },
      { name: 'payment', status: 'suggested' },
    ],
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

const longText = 'x'.repeat(300);
const graph = buildKnowledgeGraph({
  teams,
  serviceCounts: [{ service: 'shipping', count: 2 }],
  pages: [
    page('wiki_runbook_a', 'Shipping quote runbook', 'runbook', {
      status: 'established',
      description: longText,
      sources: ['slack', 'github', 'a', 'b', 'c', 'd'],
    }),
    page('wiki_alert_b', 'Shipping latency alert', 'alert'),
  ],
  memories: [
    {
      id: 'm1',
      title: 'Proxy 502s',
      context: 'Seen in us-east-2.',
      tags: [],
      archived: false,
      conversation_id: 'conv-1',
      updated_at: '2026-12-06T00:00:00.000Z',
      confidence: 0.7,
      usefulness: 0.5,
    } as never,
  ],
});

describe('buildHoverCard', () => {
  it('a runbook: type, title, confidence, a clamped description, related count, four sources at most', () => {
    const data = buildHoverCard(graph, graph.byId.get(pageNodeId('wiki_runbook_a'))!);
    expect(data).toMatchObject({
      kindLabel: 'Runbook',
      title: 'Shipping quote runbook',
      level: 'high',
    });
    expect(data.description!.length).toBeLessThanOrEqual(120);
    expect(data.description!.endsWith('…')).toBe(true);
    expect(data.facts).toContain('1 related entry');
    expect(data.sources).toHaveLength(4);
  });

  it('a service: its owner and how much is related', () => {
    const data = buildHoverCard(graph, graph.byId.get(serviceNodeId('shipping'))!);
    expect(data.facts[0]).toBe('Owned by SRE');
    expect(data.facts.some((fact) => fact.endsWith('related entries'))).toBe(true);
    const unowned = buildKnowledgeGraph({
      teams: [],
      pages: [],
      serviceCounts: [{ service: 'x1234', count: 1 }],
    });
    expect(buildHoverCard(unowned, unowned.byId.get(serviceNodeId('x1234'))!).facts[0]).toBe(
      'No owner yet'
    );
  });

  it('a memory: the investigation that found it, by the title in the cache or a short id', () => {
    const node = graph.byId.get(memoryNodeId('m1'))!;
    expect(buildHoverCard(graph, node).facts).toContain('Found in Investigation conv-1');
    expect(
      buildHoverCard(graph, node, { id: 'conv-1', title: 'Checkout is failing' }).facts
    ).toContain('Found in Checkout is failing');
  });

  it('a team: services owned, the confidence mix of them, and the top types about them', () => {
    const data = buildHoverCard(graph, graph.byId.get(teamNodeId('sre'))!);
    expect(data.facts[0]).toBe('Owns 2 services');
    expect(data.facts[1]).toMatch(/^High \d+ · Medium \d+ · Low \d+$/);
    expect(data.facts[2]).toContain('Runbooks 1');
  });
});

describe('the map hover card', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const renderMap = () =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <EuiProvider>
          <I18nProvider>
            <KnowledgeMap
              graph={graph}
              layout={layoutKnowledgeGraph(graph)}
              hidden={new Set()}
              onSelect={jest.fn()}
              height={500}
              renderHoverCard={(node) => <NodeHoverCard graph={graph} node={node} />}
            />
          </I18nProvider>
        </EuiProvider>
      </QueryClientProvider>
    );
  const nodeId = `nightshiftKnowledgeMapNode-${pageNodeId('wiki_runbook_a')}`;

  it('opens after a short delay, shows the title, and closes when the pointer leaves', () => {
    renderMap();
    fireEvent.pointerEnter(screen.getByTestId(nodeId));
    expect(screen.queryByTestId('nightshiftKnowledgeHoverCard')).not.toBeInTheDocument();
    act(() => {
      jest.advanceTimersByTime(HOVER_DELAY + 10);
    });
    expect(screen.getByTestId('nightshiftKnowledgeHoverCardTitle')).toHaveTextContent(
      'Shipping quote runbook'
    );
    expect(screen.getByTestId('nightshiftKnowledgeHoverCard')).toHaveTextContent('Click to open');
    fireEvent.pointerLeave(screen.getByTestId(nodeId));
    // A moment to reach the card, whose buttons can be clicked; then it closes.
    act(() => {
      jest.advanceTimersByTime(CARD_LEAVE_DELAY + 10);
    });
    expect(screen.queryByTestId('nightshiftKnowledgeHoverCard')).not.toBeInTheDocument();
  });

  it('does not open if the pointer leaves first, and opens on keyboard focus', () => {
    renderMap();
    fireEvent.pointerEnter(screen.getByTestId(nodeId));
    fireEvent.pointerLeave(screen.getByTestId(nodeId));
    act(() => {
      jest.advanceTimersByTime(HOVER_DELAY + 10);
    });
    expect(screen.queryByTestId('nightshiftKnowledgeHoverCard')).not.toBeInTheDocument();

    fireEvent.focus(screen.getByTestId(nodeId));
    act(() => {
      jest.advanceTimersByTime(HOVER_DELAY + 10);
    });
    expect(screen.getByTestId('nightshiftKnowledgeHoverCard')).toBeInTheDocument();
    fireEvent.blur(screen.getByTestId(nodeId));
    expect(screen.queryByTestId('nightshiftKnowledgeHoverCard')).not.toBeInTheDocument();
  });

  it('closes when the map is dragged', () => {
    renderMap();
    fireEvent.pointerEnter(screen.getByTestId(nodeId));
    act(() => {
      jest.advanceTimersByTime(HOVER_DELAY + 10);
    });
    expect(screen.getByTestId('nightshiftKnowledgeHoverCard')).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole('img', { name: /knowledge map/i }));
    expect(screen.queryByTestId('nightshiftKnowledgeHoverCard')).not.toBeInTheDocument();
  });
});

describe('NodeHoverCard state', () => {
  const renderCard = (id: string) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <EuiProvider>
          <I18nProvider>
            <NodeHoverCard graph={graph} node={graph.byId.get(id)!} />
          </I18nProvider>
        </EuiProvider>
      </QueryClientProvider>
    );

  it('shows the state beside the name of a team or service', () => {
    renderCard(serviceNodeId('payment'));
    expect(screen.getByTestId(`nightshiftEntryState-${serviceNodeId('payment')}`)).toHaveAttribute(
      'aria-label',
      'Suggested'
    );
  });

  it('shows a confirmed team as Confirmed', () => {
    renderCard(teamNodeId('sre'));
    expect(screen.getByTestId(`nightshiftEntryState-${teamNodeId('sre')}`)).toHaveAttribute(
      'aria-label',
      'Confirmed'
    );
  });

  it('shows nothing on a runbook', () => {
    renderCard(pageNodeId('wiki_runbook_a'));
    expect(screen.queryByTestId(/^nightshiftEntryState-/)).toBeNull();
  });
});
