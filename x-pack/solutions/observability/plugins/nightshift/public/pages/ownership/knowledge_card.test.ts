/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { servicePath, teamPath, wikiFilterPath } from '../../common/ownership_urls';
import { buildFacetIndex, createFacets } from '../knowledge/wiki/facets';
import { buildKnowledgeGraph } from '../knowledge/wiki/knowledge_graph';
import { filtersFromParams } from '../knowledge/wiki/tab';
import type { WikiPageSummary } from '../knowledge/wiki/types';
import {
  entryTypeCounts,
  knowledgeCounts,
  knowledgeEntries,
  knowledgeMatchCount,
} from './knowledge_card';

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
  serviceCounts: [{ service: 'shipping', count: 3 }],
  pages: [
    page('wiki_runbook_quote', 'Shipping quote failures', 'runbook'),
    page('wiki_alert_other', 'Something unrelated', 'alert'),
  ],
});
const index = buildFacetIndex(graph, teams);

describe('knowledgeCounts', () => {
  it("counts a team's entries by type, without the team's own entry and without zeros", () => {
    const counts = knowledgeCounts(graph, index, { team: 'sre' });
    expect(counts.find(({ kind }) => kind === 'runbook')?.count).toBe(1);
    expect(counts.some(({ kind }) => kind === 'team')).toBe(false);
    expect(counts.some(({ kind }) => kind === 'alert')).toBe(false);
    expect(counts.every(({ count }) => count > 0)).toBe(true);
  });

  it("counts a service's entries without the service itself", () => {
    const counts = knowledgeCounts(graph, index, { service: 'shipping' });
    expect(counts.find(({ kind }) => kind === 'runbook')?.count).toBe(1);
    expect(counts.some(({ kind }) => kind === 'service')).toBe(false);
  });
});

describe('knowledgeEntries', () => {
  const many = buildKnowledgeGraph({
    teams,
    serviceCounts: [],
    pages: [
      page('pm_old', 'Shipping outage', 'postmortem'),
      { ...page('q_new', 'Shipping error rate', 'query'), updated_at: '2026-12-05T00:00:00.000Z' },
      page('alert_1', 'Shipping latency', 'alert'),
      page('rb_1', 'Restart shipping', 'runbook'),
    ],
  });

  it('lists newest first, without teams or services', () => {
    const entries = knowledgeEntries(many, buildFacetIndex(many, teams), { team: 'sre' });
    // query is newest (2026-12-05); the rest share 2026-12-01 and sort by title.
    expect(entries.map(({ kind }) => kind)).toEqual(['query', 'runbook', 'alert', 'postmortem']);
    expect(entryTypeCounts(entries).map(({ kind }) => kind)).toHaveLength(4);
  });

  it('counts what the wiki shows when filtered, the teams and services it names included', () => {
    const facetIndex = buildFacetIndex(many, teams);
    const entries = knowledgeEntries(many, facetIndex, { team: 'sre' }).length;
    const shown = knowledgeMatchCount(many, facetIndex, { team: 'sre' });
    // The wiki filter lists the team's services too; the header number is that list's size.
    expect(shown).toBeGreaterThanOrEqual(entries);
    const { matching } = createFacets(many, facetIndex, { team: ['sre'] }, { showEmpty: false });
    expect(shown).toBe(matching.filter((node) => node.id !== 'team:sre').length);
  });
});

describe('ownership URLs', () => {
  it('the wiki links set the same filters the wiki reads from its URL', () => {
    const params = (path: string) => new URLSearchParams(path.split('?')[1]);
    expect(filtersFromParams(params(wikiFilterPath({ team: 'sre' }, 'runbook')))).toEqual({
      team: ['sre'],
      type: ['runbook'],
    });
    expect(filtersFromParams(params(wikiFilterPath({ service: 'shipping' })))).toEqual({
      service: ['shipping'],
    });
    expect(params(wikiFilterPath({ service: 'shipping' }, 'alert', 'type')).get('group')).toBe(
      'type'
    );
  });

  it('team and service links point at their page and flyout', () => {
    expect(teamPath('opex team')).toBe('/teams?team=opex%20team');
    expect(servicePath('payments-api')).toBe('/services?service=payments-api');
  });
});
