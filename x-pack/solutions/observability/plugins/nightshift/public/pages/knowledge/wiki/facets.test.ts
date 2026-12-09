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
import { buildFacetIndex, createFacets, hasKnowledge, sortOptions } from './facets';
import { buildSuggestions, buildVocabulary, parseKeyPrefix } from './suggestions';
import {
  decodePill,
  encodePill,
  filtersFromPills,
  parseStateInput,
  pillsFromFilters,
} from './search_bar';
import { filtersFromParams, modesFromParams } from './tab';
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

  it('counts a service with a wiki page of its own as known, even with nothing linked to it', () => {
    const withPage = buildKnowledgeGraph({
      teams,
      serviceCounts: [],
      pages: [page('wiki_service_imported-only', 'imported-only', 'service')],
    });
    const node = withPage.byId.get(serviceNodeId('imported-only'))!;
    expect(node.pageId).toBe('wiki_service_imported-only');
    expect(hasKnowledge(withPage, node)).toBe(true);
    // The ownership-only service next to it is still left out.
    expect(hasKnowledge(withPage, withPage.byId.get(serviceNodeId('quiet-service'))!)).toBe(false);
  });

  it('counts what is on screen: choosing a value narrows every other count, and its own too', () => {
    // Slack has two entries, one of which also came from PagerDuty.
    const all = createFacets(graph, index, {}, scope);
    expect(all.countsFor('source').get('slack')).toBe(2);
    expect(all.countsFor('source').get('elastic-pagerduty')).toBe(1);

    const narrowed = createFacets(graph, index, { source: ['elastic-pagerduty'] }, scope);
    expect(narrowed.matching.map((node) => node.id)).toEqual([pageNodeId('wiki_runbook_quote')]);
    const sources = narrowed.countsFor('source');
    // Slack drops to the overlap with PagerDuty; the selected source is what is on screen.
    expect(sources.get('slack')).toBe(1);
    expect(sources.get('elastic-pagerduty')).toBe(1);
    // Types follow the same results: only runbooks are left.
    const types = narrowed.countsFor('type');
    expect(types.get('runbook')).toBe(1);
    expect(types.get('alert')).toBeUndefined();
  });

  it('gives a value that no result has no count at all, so the panel can dim it', () => {
    const narrowed = createFacets(graph, index, { type: ['alert'] }, scope);
    expect(narrowed.countsFor('source').get('elastic-pagerduty')).toBeUndefined();
    expect(narrowed.countsFor('source').get('slack')).toBe(1);
  });

  it('counts recover when a filter is removed', () => {
    const filtered = createFacets(graph, index, { type: ['alert'] }, scope);
    expect(filtered.countsFor('type').get('runbook')).toBeUndefined();
    const cleared = createFacets(graph, index, {}, scope);
    expect(cleared.countsFor('type').get('runbook')).toBe(1);
    expect(cleared.countsFor('type').get('alert')).toBe(1);
  });

  it('matches any selected value by default and every one of them in "all" mode', () => {
    const any = createFacets(graph, index, { source: ['slack', 'elastic-pagerduty'] }, scope);
    expect(any.matching.map((node) => node.id).sort()).toEqual(
      [pageNodeId('wiki_alert_alloc'), pageNodeId('wiki_runbook_quote')].sort()
    );
    const all = createFacets(graph, index, { source: ['slack', 'elastic-pagerduty'] }, scope, {
      source: 'all',
    });
    expect(all.matching.map((node) => node.id)).toEqual([pageNodeId('wiki_runbook_quote')]);
    // Type has no "all": an entry has one type, so asking for all of two would give nothing.
    const types = createFacets(graph, index, { type: ['runbook', 'alert'] }, scope, {
      type: 'all',
    });
    expect(types.matching).toHaveLength(2);
  });

  it('counts a team, its services and their knowledge, and a service with what it links to', () => {
    const facets = createFacets(graph, index, {}, scope);
    expect(facets.countsFor('team').get('sre')).toBe(5);
    expect(facets.countsFor('service').get('shipping')).toBe(2);
    expect(facets.countWith('service', 'payment')).toBe(2);
  });

  it('breaks counts down by confidence for the strip', () => {
    const breakdown = createFacets(graph, index, {}, scope).breakdownFor('type').get('runbook');
    expect(breakdown).toEqual({ count: 1, high: 1, medium: 0, low: 0 });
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

describe('options', () => {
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

  it('counts the confidence breakdown of what is on screen', () => {
    const facets = createFacets(graph, index, { confidence: ['high'] }, scope);
    expect(facets.matching.every((node) => index.levelOf.get(node.id) === 'high')).toBe(true);
    const confidence = facets.countsFor('confidence');
    expect(confidence.get('high')).toBe(facets.matching.length);
    expect(confidence.get('low')).toBeUndefined();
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

describe('match mode in the URL', () => {
  it('reads "all" for the keys that have several values, and ignores the rest', () => {
    expect(
      modesFromParams(new URLSearchParams('match.source=all&match.team=any&match.type=all'))
    ).toEqual({ source: 'all' });
    expect(modesFromParams(new URLSearchParams(''))).toEqual({});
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

describe('state', () => {
  const stateGraph = buildKnowledgeGraph({
    teams,
    serviceCounts: [],
    pages: [page('wiki_alert_x', 'Shipping alert', 'alert')],
    services: [
      {
        id: 'shipping',
        name: 'shipping',
        status: 'suggested',
        seen_in_data: { last_seen: '2026-12-09T00:00:00.000Z' },
      },
    ] as never,
  });
  const stateIndex = buildFacetIndex(stateGraph, teams);
  const run = (state: string[]) =>
    createFacets(stateGraph, stateIndex, { state }, { showEmpty: true }).matching.map(
      (node) => node.id
    );

  it('works out each state as the Teams and Services lists do', () => {
    const state = (id: string) => stateGraph.byId.get(id)?.state;
    expect(state(teamNodeId('sre'))).toBe('confirmed');
    expect(state(teamNodeId('resilience'))).toBe('suggested');
    // Seen in data and not accepted: known. Accepted wins; with no record at all there is no state.
    expect(state(serviceNodeId('shipping'))).toBe('known');
    expect(state(serviceNodeId('payment'))).toBe('confirmed');
    expect(state(serviceNodeId('allocator'))).toBe('suggested');
    expect(state(pageNodeId('wiki_alert_x'))).toBeUndefined();
  });

  it('only teams and services match a state filter', () => {
    expect(run(['suggested']).sort()).toEqual(
      [teamNodeId('resilience'), serviceNodeId('allocator'), serviceNodeId('quiet-service')].sort()
    );
    expect(run(['known'])).toEqual([serviceNodeId('shipping')]);
    expect(run(['known', 'suggested'])).toContain(serviceNodeId('shipping'));
    expect(run(['confirmed'])).not.toContain(pageNodeId('wiki_alert_x'));
  });

  it('is read from and written to the state= URL param, and offered as a search key', () => {
    expect(filtersFromParams(new URLSearchParams('state=known&state=suggested')).state).toEqual([
      'known',
      'suggested',
    ]);
    expect(parseKeyPrefix('state: sugg')).toEqual({ key: 'state', text: 'sugg' });
    expect(parseStateInput('state:known,suggested')).toEqual(['known', 'suggested']);
    expect(parseStateInput('state:Known')).toEqual(['known']);
    expect(parseStateInput('state:nope')).toBeUndefined();
    expect(parseStateInput('team:sre')).toBeUndefined();
    const vocabulary = buildVocabulary(stateGraph, teams, (id) => id);
    expect(vocabulary.get('state')?.map((entry) => entry.label)).toEqual([
      'Confirmed',
      'Known',
      'Discovered',
    ]);
    const suggestions = buildSuggestions({
      input: 'state:sug',
      vocabulary,
      active: {},
      countWith: (key, value) =>
        createFacets(stateGraph, stateIndex, {}, { showEmpty: true }).countWith(key, value),
    });
    expect(suggestions.map((s) => `${s.key}:${s.value}`)).toEqual(['state:suggested']);
    expect(pillsFromFilters({ state: ['known'] })).toEqual([encodePill('state', 'known')]);
  });
});
