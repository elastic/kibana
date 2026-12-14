/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { findMatchingNodes } from '../register_details_route';

describe('findMatchingNodes', () => {
  const stats = {
    nodes: {
      node1: { attributes: { rack: 'eu/west/1', data: 'hot' } },
      node2: { attributes: { rack: 'eu/west/2' } },
      node3: {},
    },
  };

  it('matches a node attribute whose value contains forward slashes', () => {
    expect(findMatchingNodes(stats, 'rack:eu/west/1')).toEqual([
      { nodeId: 'node1', stats: stats.nodes.node1 },
    ]);
  });

  it('matches the decoded value of an encoded attribute', () => {
    const decoded = decodeURIComponent(encodeURIComponent('rack:eu/west/2'));

    expect(findMatchingNodes(stats, decoded)).toEqual([
      { nodeId: 'node2', stats: stats.nodes.node2 },
    ]);
  });

  it('returns no nodes when nothing matches', () => {
    expect(findMatchingNodes(stats, 'rack:eu')).toEqual([]);
  });
});
