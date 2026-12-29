/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TopologyNode } from '@kbn/significant-events-schema';
import { buildKiEdges, type KiTopology } from './ki_edges';

const node = (nodeId: string, name?: string, subtype?: string): TopologyNode => ({
  node_id: nodeId,
  node_type: 'entity',
  ...(name ? { name } : {}),
  ...(subtype ? { subtype } : {}),
  provenance: [],
});

const nodes = [
  node('web', 'web-frontend', 'service'),
  node('api', 'checkout-api', 'service'),
  node('sdk', 'sdk', 'library'),
  node('redis', 'redis', 'cache'),
  node('untyped', 'untyped-thing'),
  node('anon', undefined, 'service'),
];

const dependency = (
  sourceNodeId: string | null,
  targetNodeId: string | null,
  edgeId = `${sourceNodeId}-${targetNodeId}`
): KiTopology['edges'][number] => ({
  edge_id: edgeId,
  variants: [
    {
      source_ref: 'source',
      target_ref: 'target',
      source_node_id: sourceNodeId,
      target_node_id: targetNodeId,
      source_resolution: sourceNodeId === null ? 'unresolved' : 'slug',
      target_resolution: targetNodeId === null ? 'unresolved' : 'slug',
      provenance: [],
    },
  ],
});

const buildEdges = (edges: KiTopology['edges'], truncated = false) =>
  buildKiEdges({ topology: { nodes, edges, truncated } });

describe('buildKiEdges', () => {
  it('builds an edge by service name, in the direction of the dependency, not corroborated', () => {
    expect(buildEdges([dependency('web', 'api')])).toEqual({
      edges: [{ source: 'web-frontend', target: 'checkout-api', kind: 'ki', corroborated: false }],
      services: ['web-frontend', 'checkout-api'],
      truncated: false,
      skippedDependencies: 0,
      noServiceNodes: false,
      emptyTopology: false,
    });
  });

  it.each([
    ['an endpoint the snapshot could not match', dependency('web', null)],
    ['a source the snapshot could not match', dependency(null, 'api')],
    ['a library', dependency('web', 'sdk')],
    ['a cache', dependency('redis', 'api')],
    ['a node without a name', dependency('web', 'anon')],
    ['a node without a subtype', dependency('web', 'untyped')],
    ['a node that is not in the snapshot', dependency('web', 'ghost')],
    ['a service pointing at itself', dependency('web', 'web')],
  ])('skips %s', (_label, skipped) => {
    expect(buildEdges([skipped]).edges).toEqual([]);
  });

  it('keeps both directions, and one edge for a repeated dependency', () => {
    const { edges } = buildEdges([
      dependency('web', 'api', 'one'),
      dependency('web', 'api', 'two'),
      dependency('api', 'web', 'three'),
    ]);
    expect(edges.map(({ source, target }) => `${source}>${target}`)).toEqual([
      'web-frontend>checkout-api',
      'checkout-api>web-frontend',
    ]);
  });

  it('reads every variant of a snapshot edge', () => {
    const [{ variants }] = [dependency('web', 'api')];
    const edge = {
      edge_id: 'multi',
      variants: [...variants, ...dependency('api', 'web').variants],
    };
    expect(buildEdges([edge]).edges).toHaveLength(2);
  });

  it('passes the truncation of the snapshot through', () => {
    expect(buildEdges([], true).truncated).toBe(true);
  });

  it('counts the dependencies it skipped, but not a service pointing at itself', () => {
    const { skippedDependencies } = buildEdges([
      dependency('web', 'sdk'),
      dependency('web', null),
      dependency('web', 'web'),
      dependency('web', 'api'),
    ]);
    expect(skippedDependencies).toBe(2);
  });

  it('says so when there are named nodes and dependencies but no service node', () => {
    const result = buildKiEdges({
      topology: {
        nodes: [node('a', 'a-thing', 'application'), node('b', 'b-thing', 'microservice')],
        edges: [dependency('a', 'b')],
        truncated: false,
      },
    });
    expect(result.edges).toEqual([]);
    expect(result.noServiceNodes).toBe(true);
  });

  it('matches the service subtype in any case, as the Nightshift UI does', () => {
    const result = buildKiEdges({
      topology: {
        nodes: [node('a', 'a-thing', 'Service'), node('b', 'b-thing', 'SERVICE')],
        edges: [dependency('a', 'b')],
        truncated: false,
      },
    });
    expect(result.edges).toEqual([
      { source: 'a-thing', target: 'b-thing', kind: 'ki', corroborated: false },
    ]);
    expect(result.noServiceNodes).toBe(false);
  });

  it('flags a topology with no node at all, and only that one', () => {
    expect(
      buildKiEdges({ topology: { nodes: [], edges: [], truncated: false } }).emptyTopology
    ).toBe(true);
    expect(buildEdges([]).emptyTopology).toBe(false);
  });

  it('does not say so for a topology with no dependencies, or one with a service', () => {
    expect(buildEdges([]).noServiceNodes).toBe(false);
    expect(buildEdges([dependency('web', 'sdk')]).noServiceNodes).toBe(false);
    expect(
      buildKiEdges({ topology: { nodes: [], edges: [dependency('a', 'b')], truncated: false } })
        .noServiceNodes
    ).toBe(false);
  });

  it('flags a topology whose nodes all lack a name when it has dependencies', () => {
    const result = buildKiEdges({
      topology: {
        nodes: [node('a', undefined, 'service'), node('b', undefined, 'service')],
        edges: [dependency('a', 'b')],
        truncated: false,
      },
    });
    expect(result.edges).toEqual([]);
    expect(result.noServiceNodes).toBe(true);
  });
});
