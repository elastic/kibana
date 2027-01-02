/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  countsForTree,
  parseMermaidDecisionTree,
  reinforcePath,
} from '@kbn/nightshift-decision-trees';
import type { StoredDecisionTreeVersion } from '../decision_trees/store';
import { getDecisionTreeVersionRoute } from './get_decision_tree_version';

const { handler } =
  getDecisionTreeVersionRoute[
    'GET /internal/nightshift/decision_trees/{symptom}/versions/{version}'
  ];

const TREE_ID = 'symptom:checkout-high-latency';
const MERMAID = `flowchart TD
    S1([Checkout latency]) --> E1[Query logs]
    E1 -->|pool| X1((Connection leak))
    E1 -->|queries| X2((Slow query))`;
const TREE = parseMermaidDecisionTree(MERMAID, TREE_ID);
const NOW = '2026-11-20T10:00:00.000Z';
const LATER = '2026-11-21T10:00:00.000Z';

const V1_COUNTS = reinforcePath({
  tree: TREE,
  path: [
    { source_node_id: 'S1', target_node_id: 'E1' },
    { source_node_id: 'E1', target_node_id: 'X1', condition: 'pool' },
  ],
  now: NOW,
});
const V2_COUNTS = reinforcePath({
  tree: TREE,
  counts: V1_COUNTS,
  path: [{ source_node_id: 'E1', target_node_id: 'X2', condition: 'queries' }],
  now: LATER,
});

const version = (
  versionNumber: number,
  counts = countsForTree(TREE)
): StoredDecisionTreeVersion => ({
  tree_id: TREE_ID,
  version: versionNumber,
  author: 'system',
  summary: '',
  reinforced: true,
  node_count: TREE.nodes.length,
  edge_count: TREE.edges.length,
  learning_count: 0,
  created_at: NOW,
  markdown: MERMAID,
  mermaid: MERMAID,
  evidence_gatherer_metadata: [],
  learnings: [],
  counts,
});

const run = (
  versionNumber: number,
  versions: Array<StoredDecisionTreeVersion | undefined> = [
    version(1, V1_COUNTS),
    version(2, V2_COUNTS),
  ]
) =>
  handler({
    request: {},
    params: { path: { symptom: 'checkout-high-latency', version: versionNumber } },
    isDecisionTreesEnabled: () => true,
    getDecisionTreeStore: () => ({
      getVersion: jest.fn(async (_treeId: string, wanted: number) => versions[wanted - 1]),
    }),
  } as never);

it('reports the edges each version reinforced, against its predecessor', async () => {
  const { version: first } = await run(1);
  const { version: second } = await run(2);

  expect(first.edges_reinforced).toEqual([
    { source_node_id: 'S1', target_node_id: 'E1', condition: 'next' },
    { source_node_id: 'E1', target_node_id: 'X1', condition: 'pool' },
  ]);
  expect(second.edges_reinforced).toEqual([
    { source_node_id: 'E1', target_node_id: 'X2', condition: 'queries' },
  ]);
});

it('reports no reinforced edges when the predecessor version is missing', async () => {
  const { version: orphan } = await run(2, [undefined, version(2, V2_COUNTS)]);

  expect(orphan.edges_reinforced).toEqual([]);
});
