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
import { buildNudges, nudgeMessage, nudgeText } from './confirm_strip';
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
    slug: 'cloud',
    name: 'Cloud',
    status: 'suggested',
    aliases: [],
    history: [],
    services: [{ name: 'allocator', status: 'suggested' }],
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
      sources: ['elastic-pagerduty', 'slack'],
    }),
    page('wiki_alert_alloc', 'Allocator capacity', 'alert'),
  ],
});

describe('teamScope', () => {
  it('holds the team, its services and what links to them, not other teams', () => {
    const scope = teamScope(graph, 'sre');
    expect(scope.has(teamNodeId('sre'))).toBe(true);
    expect(scope.has(serviceNodeId('shipping'))).toBe(true);
    expect(scope.has(pageNodeId('wiki_runbook_quote'))).toBe(true);
    expect(scope.has(pageNodeId('wiki_alert_alloc'))).toBe(false);
    expect(scope.has(teamNodeId('cloud'))).toBe(false);
  });
});

describe('relatedScope', () => {
  it('is the entry and its one-hop neighbours', () => {
    expect(relatedScope(graph, serviceNodeId('shipping'))).toEqual(
      new Set([serviceNodeId('shipping'), teamNodeId('sre'), pageNodeId('wiki_runbook_quote')])
    );
  });
});

describe('sources', () => {
  it('are read from entries that have them', () => {
    expect(graph.byId.get(pageNodeId('wiki_runbook_quote'))?.sources).toEqual([
      'elastic-pagerduty',
      'slack',
    ]);
    expect(graph.byId.get(pageNodeId('wiki_alert_alloc'))?.sources).toBeUndefined();
  });
});

describe('buildNudges', () => {
  const nudges = buildNudges(graph, teams);

  it('points out unowned services that have investigations', () => {
    const noOwner = nudges.find((nudge) => nudge.type === 'noOwner');
    expect(noOwner && nudgeText(noOwner)).toBe('Nobody owns checkout');
    expect(noOwner && nudgeMessage(noOwner)).toContain('"checkout"');
  });

  it('points out services a team owns that have no runbook', () => {
    const gap = nudges.find((nudge) => nudge.type === 'noRunbook' && nudge.team.slug === 'sre');
    expect(gap && nudgeText(gap)).toBe('1 service owned by SRE has no runbook');
    expect(gap && nudgeMessage(gap)).toContain('payment');
  });

  it('only draws from what is on screen', () => {
    const onlyCloud = buildKnowledgeGraph({
      teams: [teams[1]],
      serviceCounts: [],
      pages: [],
    });
    expect(buildNudges(onlyCloud, [teams[1]]).some((nudge) => nudge.type === 'noOwner')).toBe(
      false
    );
  });
});
