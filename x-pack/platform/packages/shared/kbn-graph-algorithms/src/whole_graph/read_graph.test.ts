/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A graph read from any `EdgeReader`: the nodes first, then the links between them. */
import assert from 'node:assert/strict';
import { readGraph } from './read_graph';
import type { EdgeReader } from './types';
import { EdgeList } from './edge_list';
import { NodeTable } from './id_table';

/** A reader over lists in memory, as a test or a caller with its own store would write one. */
function memoryReader(
  nodes: [string, string, boolean][],
  links: [string, string, string][]
): EdgeReader {
  return {
    readNodes: async () => {
      const table = new NodeTable(nodes.length);
      for (const [id, subType, crownJewel] of nodes) table.add(id, subType, crownJewel);
      return table;
    },
    readEdges: async (table) => {
      const kinds: string[] = [];
      const edges = new EdgeList();
      for (const [from, kind, to] of links) {
        const [src, dst] = [table.lookup(from), table.lookup(to)];
        if (src === undefined || dst === undefined) continue;
        const code = kinds.includes(kind) ? kinds.indexOf(kind) : kinds.push(kind) - 1;
        edges.push(src, dst, code);
      }
      return { kinds, edges };
    },
  };
}

describe('readGraph', () => {
  it('builds the graph a reader gives, crown jewels and sub types included', async () => {
    const reader = memoryReader(
      [
        ['user:a', 'user', false],
        ['group:g', 'group', false],
        ['host:h', 'host', true],
      ],
      [
        ['user:a', 'member_of', 'group:g'],
        ['group:g', 'admin_to', 'host:h'],
        ['user:a', 'admin_to', 'host:nowhere'],
      ]
    );
    const read = await readGraph(reader);
    assert.equal(read.outcome, 'completed');
    if (read.outcome !== 'completed') return;
    const graph = read.graph;
    assert.deepEqual([graph.nodeCount, graph.edgeCount], [3, 2]);
    assert.deepEqual(graph.kinds, ['member_of', 'admin_to']);
    assert.deepEqual(graph.nodes.crownJewels().map(graph.nameOf), ['host:h']);
    assert.equal(graph.nodes.subType(graph.idOf('group:g')!), 'group');
    assert.deepEqual(
      [...graph.inSources.subarray(graph.inOffsets[2], graph.inOffsets[3])],
      [graph.idOf('group:g')]
    );
  });

  it('with a cap, gives the cap outcome and the counts when the graph is larger, never the graph', async () => {
    const reader = memoryReader(
      [
        ['user:a', 'user', false],
        ['group:g', 'group', false],
        ['host:h', 'host', true],
      ],
      [
        ['user:a', 'member_of', 'group:g'],
        ['group:g', 'admin_to', 'host:h'],
      ]
    );
    // A reader that does not stop by itself is checked once it has read.
    assert.deepEqual(await readGraph(reader, { maxNodes: 2 }), {
      outcome: 'cap',
      nodesRead: 3,
      edgesRead: 0,
    });
    assert.deepEqual(await readGraph(reader, { maxEdgesRead: 1 }), {
      outcome: 'cap',
      nodesRead: 3,
      edgesRead: 2,
    });
    // At the cap is not past it.
    const at = await readGraph(reader, { maxNodes: 3, maxEdgesRead: 2 });
    assert.equal(at.outcome, 'completed');
  });

  it('hands the cap to the reader, and a reader that stops early is not asked for links', async () => {
    const asked: unknown[] = [];
    const reader: EdgeReader = {
      readNodes: async (limits) => (
        asked.push(limits),
        { outcome: 'cap', nodesRead: 10, edgesRead: 0 }
      ),
      readEdges: async () => {
        throw new Error('not asked');
      },
    };
    assert.deepEqual(await readGraph(reader, { maxNodes: 5 }), {
      outcome: 'cap',
      nodesRead: 10,
      edgesRead: 0,
    });
    assert.deepEqual(asked, [{ maxNodes: 5 }]);
  });
});
