/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The names and calling shapes `@kbn/graph-algorithms` uses for a walk and a dominator tree (`walkBuffers`,
 * `reverseWalk`, `dominatorBuffers`, `dominatorTree`): buffers made once per graph and reused. Each
 * gives what this package's own functions give.
 */
import assert from 'node:assert/strict';
import {
  DomScratch,
  dominatorBuffers,
  dominatorPairs,
  dominatorTree,
  dominators,
} from './dominators';
import { graphFromTriples } from './graph';
import { WalkScratch, copyWalk, reverseWalk, walk, walkBuffers } from './walk';

const AD: [string, string, string][] = [
  ['tn', 'member_of', 'hd'],
  ['hd', 'nested_in', 'wsa'],
  ['hd', 'member_of', 'sa'],
  ['wsa', 'local_admin', 'ws'],
  ['sa', 'local_admin', 'jump'],
  ['ws', 'credentials_left', 'jlee'],
  ['ws', 'credentials_left', 'svc'],
  ['jump', 'credentials_left', 'jlee'],
  ['jlee', 'member_of', 'da'],
  ['svc', 'member_of', 'da'],
];

describe('reverseWalk', () => {
  it('walks back from one seed or many, with what the walk reached, read and how far it went', async () => {
    const graph = graphFromTriples(AD, ['da']);
    const da = graph.idOf('da')!;
    const buffers = walkBuffers(graph);
    const found = await reverseWalk(graph, da, buffers);
    assert.deepEqual([found.reached, found.edgesRead, found.maxHops], [8, 10, 5]);
    const own = copyWalk(walk(graph.rev, [da], graph.rank, new WalkScratch(graph.nodeCount)));
    assert.deepEqual([...found.nodes], [...own.nodes]);
    assert.deepEqual([...found.parents], [...own.parents]);
    const both = await reverseWalk(graph, [da, graph.idOf('ws')!], buffers);
    assert.equal(both.reached, 7, 'the nodes that reach either, the seeds left out');
  });
});

describe('dominatorTree', () => {
  it('gives each node its immediate dominator toward the seed', async () => {
    const graph = graphFromTriples(AD, ['da']);
    const da = graph.idOf('da')!;
    const tree = await dominatorTree(graph, da, dominatorBuffers(graph));
    const own = dominators(graph.rev, graph.fwd, da, new DomScratch(graph.nodeCount));
    assert.deepEqual(dominatorPairs(tree), dominatorPairs(own));
    const name = (pairs: [number, number][]) =>
      Object.fromEntries(pairs.map(([n, d]) => [graph.nameOf(n), graph.nameOf(d)]));
    assert.equal(name(dominatorPairs(tree)).tn, 'hd', 'every path from tn passes through hd');
  });
});
