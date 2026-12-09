/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { buildKnowledgeGraph, pageNodeId, serviceNodeId, teamNodeId } from './knowledge_graph';
import { buildFacetIndex, createFacets } from './facets';
import { buildRelatedSections, relatedCount, relatedTabData } from './related_sections';
import { shortInvestigationLabel, investigationLabel } from './use_investigation_infos';
import type { WikiPageSummary } from './types';

const teams: Team[] = [
  {
    slug: 'sre',
    name: 'SRE',
    status: 'confirmed',
    aliases: [],
    history: [],
    services: [
      { name: 'shipping', status: 'confirmed' },
      { name: 'payment', status: 'confirmed' },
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

const pages = [
  page('wiki_runbook_ship', 'Shipping quote runbook', 'runbook', {
    conversation_id: 'conv-a',
    authored_by: ['conv-a', 'conv-b'],
  }),
  page('wiki_alert_ship', 'Shipping latency alert', 'alert', { conversation_id: 'conv-a' }),
  page('wiki_query_pay', 'Checkout errors', 'query', {
    description: 'Looks at payment failures during checkout',
    updated_at: '2026-12-05T00:00:00.000Z',
  }),
];
const graph = buildKnowledgeGraph({
  teams,
  pages,
  serviceCounts: [{ service: 'shipping', count: 3 }],
});

describe('buildRelatedSections', () => {
  it('a service: owned by its team, with what is known about it, by type, gaps as 0', () => {
    const data = buildRelatedSections(graph, graph.byId.get(serviceNodeId('shipping'))!);
    expect(data.ownedBy.map((item) => item.node.id)).toEqual([teamNodeId('sre')]);
    expect(data.ownedBy[0].reason).toBe('owns it');
    expect(data.appliesTo).toEqual([]);
    const about = data.knowledge!;
    expect(about.byKind.get('runbook')?.map((item) => item.node.label)).toEqual([
      'Shipping quote runbook',
    ]);
    expect(about.byKind.get('alert')).toHaveLength(1);
    expect(about.byKind.get('postmortem')).toEqual([]);
    expect(about.total).toBe(2);
  });

  it('a runbook: applies to its service, use-with its siblings, learned from its investigations', () => {
    const data = buildRelatedSections(graph, graph.byId.get(pageNodeId('wiki_runbook_ship'))!);
    expect(data.ownedBy).toEqual([]);
    expect(data.appliesTo.map((item) => item.node.id)).toEqual([serviceNodeId('shipping')]);
    expect(data.appliesTo[0].reason).toBe('about shipping');
    expect(data.useWith.map((item) => item.node.label)).toEqual(['Shipping latency alert']);
    expect(data.useWith[0].reason).toBe('same service: shipping');
    expect(data.learnedFrom).toEqual(['conv-a', 'conv-b']);
    expect(data.knowledge).toBeUndefined();
  });

  it('a name only in the text is a name match, kept apart from what the entry is about', () => {
    const data = buildRelatedSections(graph, graph.byId.get(pageNodeId('wiki_query_pay'))!);
    expect(data.appliesTo).toEqual([]);
    expect(data.possibly.map((item) => item.node.id)).toEqual([serviceNodeId('payment')]);
    expect(data.possibly[0]).toMatchObject({ reason: 'name match', direct: false });
  });

  it('a team: what its services have, and no owner of its own', () => {
    const data = buildRelatedSections(graph, graph.byId.get(teamNodeId('sre'))!);
    expect(data.ownedBy).toEqual([]);
    expect(data.knowledge?.byKind.get('runbook')).toHaveLength(1);
    expect(data.knowledge?.total).toBe(2);
    expect(data.possibly.map((item) => item.node.label)).toEqual(['Checkout errors']);
  });

  it('ranks direct links before name matches, then by confidence and recency', () => {
    const data = buildRelatedSections(graph, graph.byId.get(serviceNodeId('shipping'))!);
    const labels = data.knowledge!.byKind.get('runbook')!.map((item) => item.node.label);
    expect(labels).toEqual(['Shipping quote runbook']);
    expect(relatedCount(data)).toBe(1 + 2);
    expect(relatedCount(data, 4)).toBe(1 + 2 + 4);
  });
});

describe('investigation facet', () => {
  const index = buildFacetIndex(graph, teams);

  it('carries the investigations that found each entry', () => {
    expect(graph.byId.get(pageNodeId('wiki_runbook_ship'))?.foundIn).toEqual(['conv-a', 'conv-b']);
    expect(graph.byId.get(pageNodeId('wiki_query_pay'))?.foundIn).toBeUndefined();
  });

  it('counts how many entries each investigation found, within the other filters', () => {
    const facets = createFacets(graph, index, {}, { showEmpty: false });
    const counts = facets.countsFor('investigation');
    expect(counts.get('conv-a')).toBe(2);
    expect(counts.get('conv-b')).toBe(1);
    const narrowed = createFacets(graph, index, { type: ['alert'] }, { showEmpty: false });
    expect(narrowed.countsFor('investigation').get('conv-a')).toBe(1);
    expect(narrowed.countsFor('investigation').get('conv-b')).toBeUndefined();
  });

  it('filters to the entries an investigation found, with other investigations ORed', () => {
    const only = createFacets(graph, index, { investigation: ['conv-b'] }, { showEmpty: false });
    expect(only.matching.map((node) => node.id)).toEqual([pageNodeId('wiki_runbook_ship')]);
    const either = createFacets(
      graph,
      index,
      { investigation: ['conv-a', 'conv-b'] },
      { showEmpty: false }
    );
    expect(either.matching).toHaveLength(2);
  });
});

describe('investigation titles', () => {
  it('fall back to a short id when the investigation cannot be read', () => {
    expect(shortInvestigationLabel('670cb8478c6a43f0')).toBe('Investigation 670cb847');
    expect(investigationLabel(undefined, '670cb8478c6a43f0')).toBe('Investigation 670cb847');
    expect(investigationLabel({ id: 'x' }, '670cb8478c6a43f0')).toBe('Investigation 670cb847');
    expect(investigationLabel({ id: 'x', title: 'Checkout is failing' }, 'x')).toBe(
      'Checkout is failing'
    );
  });
});

describe('relatedTabData', () => {
  it('groups teams, then services, then the other types by count', () => {
    const node = graph.byId.get(serviceNodeId('shipping'))!;
    const tab = relatedTabData(buildRelatedSections(graph, node), node);
    const kinds = [...tab.byKind.keys()];
    const firstEntry = kinds.findIndex((kind) => kind !== 'team' && kind !== 'service');
    const records = firstEntry === -1 ? kinds : kinds.slice(0, firstEntry);
    expect(records).toEqual(['team', 'service'].filter((kind) => records.includes(kind as never)));
    const sizes = [...tab.byKind.entries()]
      .filter(([kind]) => kind !== 'team' && kind !== 'service')
      .map(([, items]) => items.length);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    expect(tab.total).toBe(sizes.reduce((sum, size) => sum + size, 0));
    const ids = [...tab.byKind.values()].flat().map((item) => item.node.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
