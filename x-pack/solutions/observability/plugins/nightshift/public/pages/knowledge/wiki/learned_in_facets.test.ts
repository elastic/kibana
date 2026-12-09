/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { NO_VALUE, buildFacetIndex, createFacets } from './facets';
import { groupNodes, resetSessionGroupChoice, resolveGroup, saveGroup } from './grouping';
import { buildKnowledgeGraph, serviceNodeId, teamNodeId } from './knowledge_graph';
import { filtersFromParams, FILTER_URL_KEYS } from './tab';
import type { WikiPageSummary } from './types';

const scan = {
  kind: 'scan' as const,
  id: 'scan-1',
  label: 'GitHub scan · 9 Dec',
  at: '2026-12-09T10:00:00.000Z',
};
const chat = { kind: 'chat' as const, id: 'chat-1', label: 'Chat', at: '2026-12-02T10:00:00.000Z' };

const teams = [
  {
    slug: 'sre',
    name: 'SRE',
    status: 'suggested',
    aliases: [],
    history: [],
    learned_in: scan,
    learned_in_changes: [{ ...scan, change: 'created' }],
    services: [
      {
        name: 'checkout',
        status: 'suggested',
        learned_in: scan,
        learned_in_changes: [{ ...scan, change: 'updated' }],
      },
    ],
  },
  { slug: 'cloud', name: 'Cloud', status: 'confirmed', aliases: [], history: [], services: [] },
] as unknown as Team[];

const pages = [
  {
    id: 'wiki_runbook_a',
    title: 'Checkout runbook',
    entity_type: 'runbook',
    status: 'tentative',
    corroborations: 0,
    // An older page: found in an investigation, with no Learned in of its own.
    conversation_id: 'conv-1',
  },
  {
    id: 'wiki_alert_b',
    title: 'Latency alert',
    entity_type: 'alert',
    status: 'tentative',
    corroborations: 0,
    learned_in: chat,
    learned_in_changes: [{ ...chat, change: 'created' }],
  },
  {
    id: 'wiki_service_checkout',
    title: 'checkout',
    entity_type: 'service',
    status: 'tentative',
    corroborations: 0,
    learned_in: scan,
    learned_in_changes: [{ ...scan, change: 'updated' }],
  },
] as unknown as WikiPageSummary[];

const graph = buildKnowledgeGraph({ pages, teams, serviceCounts: [] });
const index = buildFacetIndex(graph, teams);
const ids = (filters: Parameters<typeof createFacets>[2]) =>
  createFacets(graph, index, filters, { showEmpty: true }).matching.map(({ id }) => id);

describe('Learned in on the graph', () => {
  it('carries a record or page learned_in and learned_in_changes onto its node', () => {
    expect(graph.byId.get(teamNodeId('sre'))?.learnedIn?.id).toBe('scan-1');
    expect(graph.byId.get(teamNodeId('cloud'))?.learnedIn).toBeUndefined();
    // The team's own record and the page about the service are merged, the run once.
    const checkout = graph.byId.get(serviceNodeId('checkout'));
    expect(checkout?.learnedInChanges?.map(({ id }) => id)).toEqual(['scan-1']);
  });
});

describe('Learned in filters', () => {
  it('filters by run id, including teams and services that have no wiki page', () => {
    expect(ids({ learned_in: ['scan-1'] }).sort()).toEqual(['service:checkout', 'team:sre'].sort());
  });

  it('reads an older page found in an investigation as learned in that investigation', () => {
    expect(ids({ learned_in: ['conv-1'] })).toEqual(['page:wiki_runbook_a']);
    expect(ids({ learned_in_kind: ['investigation'] })).toEqual(['page:wiki_runbook_a']);
  });

  it('filters by a whole kind, and by several values ORed', () => {
    expect(ids({ learned_in_kind: ['chat'] })).toEqual(['page:wiki_alert_b']);
    expect(ids({ learned_in: ['scan-1', 'chat-1'] })).toHaveLength(3);
  });

  it('finds what nobody learned with the no-value filter', () => {
    expect(ids({ learned_in: [NO_VALUE] })).toEqual(['team:cloud']);
  });
});

describe('Group by Learned in', () => {
  it('groups by run, and entries with none are last', () => {
    const groups = groupNodes(graph.nodes, 'learned_in', index);
    expect(groups.map(({ value }) => value)).toEqual(['scan-1', 'chat-1', 'conv-1', NO_VALUE]);
    expect(groups[0].nodes.map(({ id }) => id).sort()).toEqual(['service:checkout', 'team:sre']);
  });
});

describe('what-we-found default grouping', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetSessionGroupChoice();
  });

  it('is type for a scan, instead of the saved choice, until a grouping is picked', () => {
    window.localStorage.setItem('nightshift.wiki.groupBy', 'source');
    expect(resolveGroup(null, { learned_in: ['scan-1'] }, true)).toBe('type');
    expect(resolveGroup(null, { learned_in: ['scan-1'] }, false)).toBe('source');
    expect(resolveGroup('team', { learned_in: ['scan-1'] }, true)).toBe('team');
    saveGroup('service');
    expect(resolveGroup(null, { learned_in: ['scan-1'] }, true)).toBe('service');
  });
});

describe('Learned in in the URL', () => {
  it('uses learned_in and learned_in_kind', () => {
    expect(FILTER_URL_KEYS.learned_in).toBe('learned_in');
    expect(FILTER_URL_KEYS.learned_in_kind).toBe('learned_in_kind');
  });

  it('reads comma lists, the older investigation param, and drops unknown kinds', () => {
    expect(filtersFromParams(new URLSearchParams('learned_in=a,b'))).toEqual({
      learned_in: ['a', 'b'],
    });
    expect(filtersFromParams(new URLSearchParams('investigation=c&learned_in=a'))).toEqual({
      learned_in: ['a', 'c'],
    });
    expect(
      filtersFromParams(new URLSearchParams('learned_in_kind=scan&learned_in_kind=nope'))
    ).toEqual({ learned_in_kind: ['scan'] });
  });
});
