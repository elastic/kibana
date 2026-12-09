/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KnowledgeNode } from './knowledge_graph';
import { buildFacetIndex, valuesOf, GROUP_DIMENSIONS } from './facets';
import { groupNodes, parseGroup, OTHER_GROUP } from './grouping';
import { learnMethodLabel, learnMethodOf, learnMethodsOf } from './learned_in';

const run = (
  kind: 'scan' | 'investigation' | 'chat',
  id: string,
  label: string,
  source?: string
) => ({
  kind,
  id,
  label,
  at: '2026-12-01T00:00:00.000Z',
  ...(source ? { source } : {}),
});

const node = (id: string, partial: Partial<KnowledgeNode> = {}): KnowledgeNode => ({
  id,
  kind: 'runbook',
  label: id,
  certainty: 'unconfirmed',
  cluster: 'knowledge',
  investigations: 0,
  ...partial,
});

describe('Learn method', () => {
  it('is the kind of work: every scan is a scan, whichever source', () => {
    expect(learnMethodOf(run('investigation', 'c1', 'Checkout outage'))).toBe('investigation');
    expect(learnMethodOf(run('chat', 'c2', 'Chat'))).toBe('chat');
    expect(learnMethodOf(run('scan', 's1', 'My Elastic PagerDuty scan · 9 Dec', 'pagerduty'))).toBe(
      'scan'
    );
    expect(learnMethodOf(run('scan', 's2', 'GitHub scan · 9 Dec'))).toBe('scan');
  });

  it('names each method', () => {
    expect(learnMethodLabel('investigation')).toBe('Investigation');
    expect(learnMethodLabel('chat')).toBe('Chat');
    expect(learnMethodLabel('scan')).toBe('Scan');
  });

  it('puts every scan in one group, an entry learned several ways under each', () => {
    const nodes = [
      node('a', { learnedIn: run('scan', 's1', 'PagerDuty scan · 1 Dec', 'pagerduty') }),
      node('b', { learnedIn: run('scan', 's2', 'Rootly scan · 9 Dec', 'rootly') }),
      node('c', {
        learnedInChanges: [
          { ...run('scan', 's3', 'GitHub scan · 2 Dec', 'github'), change: 'created' },
          { ...run('investigation', 'c1', 'Outage'), change: 'updated' },
        ],
      }),
      node('d'),
    ];
    expect(learnMethodsOf(nodes[2])).toEqual(['scan', 'investigation']);
    const graph = {
      nodes,
      edges: [],
      byId: new Map(nodes.map((n) => [n.id, n])),
      neighbours: new Map(),
    };
    const index = buildFacetIndex(graph, []);
    expect(valuesOf(index, nodes[1], 'learn_method')).toEqual(['scan']);
    const groups = groupNodes(nodes, 'learn_method', index);
    expect(Object.fromEntries(groups.map((g) => [g.value, g.nodes.map((n) => n.id)]))).toEqual({
      scan: ['a', 'b', 'c'],
      investigation: ['c'],
      [OTHER_GROUP]: ['d'],
    });
  });

  it('replaces Learned in in the Group by menu; the old URL value still works', () => {
    expect(GROUP_DIMENSIONS).toContain('learn_method');
    expect(GROUP_DIMENSIONS).not.toContain('learned_in');
    expect(parseGroup('learned_in')).toBe('learn_method');
    expect(parseGroup('learn_method')).toBe('learn_method');
  });
});
