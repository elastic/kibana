/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import {
  buildKnowledgeGraph,
  pageNodeId,
  relatedScope,
  serviceNodeId,
  teamNodeId,
  teamScope,
} from './knowledge_graph';
import {
  buildFacetIndex,
  createFacets,
  hasKnowledge,
  isNew,
  needsReview,
  sortOptions,
  tabNodes,
} from './facets';
import { buildSuggestions, buildVocabulary, parseKeyPrefix } from './suggestions';
import { decodePill, encodePill, filtersFromPills, pillsFromFilters } from './search_bar';
import { filtersFromParams } from './tab';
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
  {
    slug: 'resilience',
    name: 'Resilience',
    status: 'suggested',
    aliases: [],
    history: [],
    services: [
      { name: 'allocator', status: 'suggested' },
      { name: 'quiet-service', status: 'suggested' },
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

const graph = buildKnowledgeGraph({
  teams,
  serviceCounts: [
    { service: 'shipping', count: 3 },
    { service: 'checkout', count: 5 },
  ],
  pages: [
    page('wiki_runbook_quote', 'Shipping quote failures', 'runbook', {
      status: 'established',
      sources: ['elastic-pagerduty', 'slack'],
      updated_at: '2026-12-06T00:00:00.000Z',
    }),
    page('wiki_alert_alloc', 'Allocator capacity', 'alert', { sources: ['slack'] }),
    page('wiki_query_pay', 'Payment errors', 'query'),
  ],
});
const index = buildFacetIndex(graph, teams);
const scope = { showEmpty: false };

describe('scopes', () => {
  it('a team holds itself, its services and what links to them, not other teams', () => {
    const team = teamScope(graph, 'sre');
    expect(team.has(serviceNodeId('shipping'))).toBe(true);
    expect(team.has(pageNodeId('wiki_runbook_quote'))).toBe(true);
    expect(team.has(pageNodeId('wiki_alert_alloc'))).toBe(false);
    expect(team.has(teamNodeId('resilience'))).toBe(false);
  });

  it('related is the entry and its one-hop neighbours', () => {
    expect(relatedScope(graph, serviceNodeId('shipping'))).toEqual(
      new Set([serviceNodeId('shipping'), teamNodeId('sre'), pageNodeId('wiki_runbook_quote')])
    );
  });
});

describe('createFacets', () => {
  it('hides services that are only ownership records unless asked', () => {
    const quiet = graph.byId.get(serviceNodeId('quiet-service'))!;
    expect(hasKnowledge(graph, quiet)).toBe(false);
    expect(createFacets(graph, index, {}, scope).matching).not.toContain(quiet);
    expect(createFacets(graph, index, {}, { showEmpty: true }).matching).toContain(quiet);
  });

  it('counts each dimension without its own selection, so alternatives can still be added', () => {
    const facets = createFacets(graph, index, { type: ['runbook'], source: ['slack'] }, scope);
    expect(facets.matching.map((node) => node.id)).toEqual([pageNodeId('wiki_runbook_quote')]);
    // Type counts ignore the type selection but keep source=slack.
    const types = facets.countsFor('type');
    expect(types.get('runbook')).toBe(1);
    expect(types.get('alert')).toBe(1);
    expect(types.get('query')).toBeUndefined();
    // Source counts ignore the source selection but keep type=runbook.
    const sources = facets.countsFor('source');
    expect(sources.get('elastic-pagerduty')).toBe(1);
    expect(sources.get('slack')).toBe(1);
  });

  it('counts a team, its services and their knowledge, and a service with what it links to', () => {
    const facets = createFacets(graph, index, {}, scope);
    expect(facets.countsFor('team').get('sre')).toBe(5);
    expect(facets.countsFor('service').get('shipping')).toBe(2);
    expect(facets.countWith('service', 'payment')).toBe(2);
    expect(facets.countWithout('team')).toBe(facets.matching.length);
  });

  it('breaks counts down by confidence for the strip', () => {
    const breakdown = createFacets(graph, index, {}, scope).breakdownFor('type').get('runbook');
    expect(breakdown).toEqual({ count: 1, high: 1, medium: 0, low: 0 });
  });

  it('narrows to services with no runbook', () => {
    const facets = createFacets(graph, index, {}, { showEmpty: false, gap: 'runbook' });
    expect(facets.matching.map((node) => node.label).sort()).toEqual(['allocator', 'checkout', 'payment']);
  });

  it('applies key/value pills: same key OR, different keys AND', () => {
    const facets = createFacets(
      graph,
      index,
      { type: ['runbook', 'alert'], text: ['shipping'] },
      scope
    );
    expect(facets.matching.map((node) => node.id)).toEqual([pageNodeId('wiki_runbook_quote')]);
  });
});

describe('tabs', () => {
  const now = Date.parse('2026-12-10T00:00:00.000Z');
  it('Needs review is low confidence and unconfirmed owners; New this week is the last 7 days', () => {
    const nodes = createFacets(graph, index, {}, scope).matching;
    expect(tabNodes(nodes, 'review', now).every(needsReview)).toBe(true);
    expect(tabNodes(nodes, 'review', now).map((node) => node.id)).toContain(
      serviceNodeId('allocator')
    );
    expect(tabNodes(nodes, 'new', now).map((node) => node.id)).toEqual([
      pageNodeId('wiki_runbook_quote'),
    ]);
    expect(isNew(graph.byId.get(pageNodeId('wiki_alert_alloc'))!, now)).toBe(false);
  });

  it('sorts options with results first and empty ones last', () => {
    expect(
      sortOptions(
        ['a', 'b', 'c'],
        new Map([
          ['b', 3],
          ['c', 1],
        ])
      )
    ).toEqual(['b', 'c', 'a']);
  });
});

describe('suggestions', () => {
  const vocabulary = buildVocabulary(graph, teams, (id) => (id === 'slack' ? 'Slack' : id));
  const facets = createFacets(graph, index, {}, scope);
  const suggest = (input: string) =>
    buildSuggestions({ input, vocabulary, active: {}, countWith: facets.countWith });

  it('matches typed text against values, with counts', () => {
    const results = suggest('resilienc');
    expect(results.map((s) => `${s.key}:${s.value}`)).toEqual(
      expect.arrayContaining([
        'team:resilience',
        'owner:resilience',
        'title:resilienc',
        'text:resilienc',
      ])
    );
    expect(results.find((s) => s.key === 'team')?.count).toBeGreaterThan(0);
  });

  it('matches typed text against keys and labels', () => {
    expect(suggest('run').map((s) => `${s.key}:${s.value}`)).toContain('type:runbook');
    expect(suggest('typ').filter((s) => s.key === 'type').length).toBe(5);
  });

  it('lists every value of a key typed before a colon', () => {
    expect(parseKeyPrefix('team: res')).toEqual({ key: 'team', text: 'res' });
    expect(suggest('team:').map((s) => s.value)).toEqual(['sre', 'resilience']);
    expect(suggest('source:').map((s) => s.label)).toEqual(['Slack', 'elastic-pagerduty']);
  });

  it('leaves out values already applied and suggests nothing for empty input', () => {
    const results = buildSuggestions({
      input: 'type:',
      vocabulary,
      active: { type: ['runbook'] },
      countWith: facets.countWith,
    });
    expect(results.map((s) => s.value)).not.toContain('runbook');
    expect(suggest('')).toEqual([]);
  });
});

describe('pills and the URL', () => {
  it('round-trips pills, groups same keys, and reads filters from the URL', () => {
    const pills = [
      encodePill('type', 'runbook'),
      encodePill('type', 'alert'),
      encodePill('text', 'a:b'),
    ];
    expect(decodePill(pills[2])).toEqual({ key: 'text', value: 'a:b' });
    const filters = filtersFromPills(pills);
    expect(filters).toEqual({ type: ['runbook', 'alert'], text: ['a:b'] });
    expect(pillsFromFilters(filters)).toEqual(pills);
    expect(
      filtersFromParams(new URLSearchParams('type=runbook&teamFilter=sre&svc=shipping&q=disk'))
    ).toEqual({ type: ['runbook'], team: ['sre'], service: ['shipping'], text: ['disk'] });
  });
});
