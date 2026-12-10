/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The graph is held as `@kbn/graph-algorithms` holds it (elastic/kibana#308545, `graph.ts`): edges
 * both ways as compressed sparse rows, one kind byte per edge, ids in a packed table.
 */
import assert from 'node:assert/strict';
import { graphBuilder, graphFromTriples } from './graph';
import type { GraphLayout } from './graph';

describe('graphBuilder', () => {
  it('holds every edge both ways, in the order added, with a kind byte each', () => {
    const builder = graphBuilder();
    const [a, c, d] = ['a', 'c', 'd'].map((id) => builder.intern(id));
    builder.addEdge(a, 'member_of', c);
    builder.addEdge(d, 'admin_to', c);
    builder.addEdge(a, 'admin_to', d);
    assert.equal(builder.intern('a'), a, 'an id is interned once');
    assert.equal(builder.nodeCount(), 3);
    assert.equal(builder.nameOf(d), 'd');
    const graph: GraphLayout = builder.build();
    assert.deepEqual([graph.nodeCount, graph.edgeCount], [3, 3]);
    assert.deepEqual(graph.kinds, ['member_of', 'admin_to']);
    assert.deepEqual([...graph.outOffsets], [0, 2, 2, 3]);
    assert.deepEqual([...graph.outTargets], [c, d, c]);
    assert.deepEqual([...graph.outKinds], [0, 1, 1]);
    assert.deepEqual([...graph.inOffsets], [0, 0, 2, 3]);
    assert.deepEqual([...graph.inSources], [a, d, a]);
    assert.deepEqual([...graph.inKinds], [0, 1, 1]);
    assert.equal(graph.nameOf(c), 'c');
    assert.equal(graph.idOf('d'), d);
    assert.equal(graph.idOf('nobody'), undefined);
  });

  it('can be used once', () => {
    const builder = graphBuilder();
    builder.intern('a');
    builder.build();
    assert.throws(() => builder.build(), /built once/);
    assert.throws(() => builder.intern('b'), /built once/);
  });

  it('marks crown jewels and sub types when asked, and ranks nodes in id order', () => {
    const builder = graphBuilder();
    const b = builder.intern('b', { subType: 'group', crownJewel: true });
    const a = builder.intern('a', { subType: 'user' });
    builder.addEdge(a, 'member_of', b);
    const graph = builder.build();
    assert.deepEqual(graph.nodes.crownJewels(), [b]);
    assert.equal(graph.nodes.subType(a), 'user');
    assert.deepEqual([...graph.rank], [1, 0]);
  });

  it('refuses facts that differ from those a node was first interned with, never drops them', () => {
    const builder = graphBuilder();
    const b = builder.intern('b', { subType: 'group' });
    assert.equal(builder.intern('b'), b, 'no facts: the node as it is');
    assert.equal(builder.intern('b', { subType: 'group' }), b, 'the same facts again');
    assert.throws(
      () => builder.intern('b', { crownJewel: true }),
      /b was interned with other facts/
    );
    assert.throws(
      () => builder.intern('b', { subType: 'user' }),
      /b was interned with other facts/
    );
  });
});

describe('graphFromTriples', () => {
  it('lays the graph out as the builder does', () => {
    const triples: [string, string, string][] = [
      ['a', 'member_of', 'c'],
      ['d', 'admin_to', 'c'],
      ['a', 'admin_to', 'd'],
    ];
    const builder = graphBuilder();
    for (const [from, kind, to] of triples)
      builder.addEdge(builder.intern(from), kind, builder.intern(to));
    const [ours, built] = [graphFromTriples(triples, []), builder.build()];
    for (const field of [
      'inOffsets',
      'inSources',
      'inKinds',
      'outOffsets',
      'outTargets',
      'outKinds',
    ] as const) {
      assert.deepEqual([...ours[field]], [...built[field]], field);
    }
  });
});
