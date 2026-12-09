/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LearnedInChange, Team } from '@kbn/nightshift-investigations-plugin/common';
import { UNOWNED_CLUSTER, type KnowledgeNode } from './knowledge_graph';
import {
  describeRuns,
  isConfirmable,
  needsOwner,
  resolveFoundRuns,
  runChangeOf,
  sourceLabelOf,
  summarize,
  suggestedOwnerOf,
} from './run_view_model';

const run = (id: string, kind: 'scan' | 'investigation', change: 'created' | 'updated') =>
  ({
    kind,
    id,
    label: kind === 'scan' ? 'GitHub scan · 9 Dec' : 'Checkout is failing',
    at: '2026-12-09T10:00:00.000Z',
    change,
  }) as LearnedInChange;

const node = (partial: Partial<KnowledgeNode> & Pick<KnowledgeNode, 'id' | 'kind'>) =>
  ({
    label: partial.id,
    certainty: 'unconfirmed',
    cluster: 'team:sre',
    investigations: 0,
    ...partial,
  }) as KnowledgeNode;

const nodes: KnowledgeNode[] = [
  node({
    id: 'team:sre',
    kind: 'team',
    record: 'suggested',
    learnedInChanges: [run('s1', 'scan', 'created')],
  }),
  node({
    id: 'service:checkout',
    kind: 'service',
    record: 'suggested',
    service: 'checkout',
    learnedInChanges: [run('s1', 'scan', 'updated')],
  }),
  node({
    id: 'service:orphan',
    kind: 'service',
    record: 'none',
    cluster: UNOWNED_CLUSTER,
    learnedInChanges: [run('s1', 'scan', 'created')],
  }),
  node({ id: 'page:a', kind: 'alert', learnedInChanges: [run('i1', 'investigation', 'created')] }),
];

describe('resolveFoundRuns', () => {
  it('is the scan runs the filters name', () => {
    expect(resolveFoundRuns({ learned_in: ['s1'] }, nodes).map(({ id }) => id)).toEqual(['s1']);
  });

  it('is none for an investigation, a mix, an unknown id, no filter, or a kind filter', () => {
    expect(resolveFoundRuns({ learned_in: ['i1'] }, nodes)).toEqual([]);
    expect(resolveFoundRuns({ learned_in: ['s1', 'i1'] }, nodes)).toEqual([]);
    expect(resolveFoundRuns({ learned_in: ['nope'] }, nodes)).toEqual([]);
    expect(resolveFoundRuns({}, nodes)).toEqual([]);
    expect(resolveFoundRuns({ learned_in: ['s1'], learned_in_kind: ['scan'] }, nodes)).toEqual([]);
  });
});

describe('what we found', () => {
  it('names the source without the word scan', () => {
    expect(sourceLabelOf('GitHub scan · 9 Dec')).toBe('GitHub · 9 Dec');
    const runs = resolveFoundRuns({ learned_in: ['s1'] }, nodes);
    expect(describeRuns(runs)).toBe('GitHub · 9 Dec');
  });

  it('summarises teams, services, those with no owner, and wiki entries', () => {
    expect(summarize(nodes.slice(0, 3))).toEqual({ teams: 1, services: 2, needOwner: 1, wiki: 0 });
    expect(summarize(nodes).wiki).toBe(1);
  });

  it('marks New when a run created it and Updated when it only changed it', () => {
    const runs = resolveFoundRuns({ learned_in: ['s1'] }, nodes);
    expect(runChangeOf(nodes[0], runs)).toBe('created');
    expect(runChangeOf(nodes[1], runs)).toBe('updated');
    expect(runChangeOf(nodes[3], runs)).toBeUndefined();
  });

  it('flags services with no owner, and only suggested records as confirmable', () => {
    expect(needsOwner(nodes[2])).toBe(true);
    expect(needsOwner(nodes[1])).toBe(false);
    expect(isConfirmable(nodes[0])).toBe(true);
    expect(isConfirmable(nodes[2])).toBe(false);
    expect(isConfirmable(nodes[3])).toBe(false);
  });

  it('finds the team a service is suggested to belong to', () => {
    const teams = [
      {
        slug: 'sre',
        name: 'SRE',
        status: 'suggested',
        aliases: [],
        history: [],
        services: [{ name: 'checkout', status: 'suggested' }],
      },
    ] as unknown as Team[];
    expect(suggestedOwnerOf(teams, nodes[1])).toBe('sre');
    expect(suggestedOwnerOf(teams, nodes[2])).toBeUndefined();
  });
});
