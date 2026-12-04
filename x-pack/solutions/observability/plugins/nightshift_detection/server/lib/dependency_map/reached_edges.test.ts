/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DependencyEdge } from '../../../common/dependency_map';
import { getNeighborhood, getReachedEdges, type ReachDirection } from './reached_edges';

/** An edge from a `source>target` pair. */
const edge = (pair: string): DependencyEdge => {
  const [source, target] = pair.split('>');
  return { source, target, kind: 'ki', corroborated: false, observed_at: 1 };
};

const pairs = (edges: DependencyEdge[]) => edges.map(({ source, target }) => `${source}>${target}`);

/** The edges of the topology the Nightshift UI shows. */
const EDGES = [
  'checkout>pricing',
  'edge>checkout',
  'edge>search',
  'search>catalogue-cache',
  'search>recommendations',
].map(edge);

const reach = (service: string, depth: number, direction: ReachDirection, edges = EDGES) =>
  pairs(getReachedEdges({ edges, service, depth, direction }));

describe('getReachedEdges', () => {
  describe('downstream', () => {
    it('follows what the service depends on hop by hop, and leaves out what depends on it', () => {
      expect(reach('edge', 3, 'downstream')).toEqual([
        'edge>checkout',
        'edge>search',
        'checkout>pricing',
        'search>catalogue-cache',
        'search>recommendations',
      ]);
      expect(reach('checkout', 3, 'downstream')).toEqual(['checkout>pricing']);
    });

    it('stops at the depth', () => {
      expect(reach('edge', 1, 'downstream')).toEqual(['edge>checkout', 'edge>search']);
    });
  });

  describe('upstream', () => {
    it('follows what depends on the service hop by hop, and leaves out what it depends on', () => {
      expect(reach('pricing', 3, 'upstream')).toEqual(['checkout>pricing', 'edge>checkout']);
      expect(reach('catalogue-cache', 3, 'upstream')).toEqual([
        'search>catalogue-cache',
        'edge>search',
      ]);
      expect(reach('checkout', 3, 'upstream')).toEqual(['edge>checkout']);
    });

    it('stops at the depth', () => {
      expect(reach('pricing', 1, 'upstream')).toEqual(['checkout>pricing']);
    });
  });

  it.each<ReachDirection>(['downstream', 'upstream'])(
    'gives nothing for an unknown service or a depth of 0, %s',
    (direction) => {
      expect(reach('ghost', 3, direction)).toEqual([]);
      expect(reach('edge', 0, direction)).toEqual([]);
    }
  );

  it('gives nothing for a service with no dependency downstream, or nothing upstream of it', () => {
    expect(reach('pricing', 3, 'downstream')).toEqual([]);
    expect(reach('edge', 3, 'upstream')).toEqual([]);
  });

  it.each<ReachDirection>(['downstream', 'upstream'])(
    'ends on a cycle, returning the edge that closes it once, %s',
    (direction) => {
      const cycle = ['a>b', 'b>c', 'c>a'].map(edge);
      expect(reach('a', 50, direction, cycle)).toHaveLength(3);
    }
  );

  it('returns an edge once when two paths reach the same service', () => {
    const diamond = ['a>b', 'a>c', 'b>d', 'c>d', 'd>e'].map(edge);
    expect(reach('a', 10, 'downstream', diamond)).toEqual(['a>b', 'a>c', 'b>d', 'c>d', 'd>e']);
    expect(reach('e', 10, 'upstream', diamond)).toEqual(['d>e', 'b>d', 'c>d', 'a>b', 'a>c']);
  });

  it.each<[ReachDirection, string]>([
    ['downstream', 's0'],
    ['upstream', 's50000'],
  ])('walks a long chain without recursing, %s', (direction, service) => {
    const chain = Array.from({ length: 50_000 }, (_, index) => edge(`s${index}>s${index + 1}`));
    expect(reach(service, 100_000, direction, chain)).toHaveLength(50_000);
  });
});

describe('getNeighborhood', () => {
  const tagged = (service: string, depth: number, edges = EDGES) =>
    getNeighborhood({ edges, service, depth }).map(
      ({ source, target, direction }) => `${direction}:${source}>${target}`
    );

  it('tags what the service depends on and what depends on it, downstream first', () => {
    expect(tagged('checkout', 3)).toEqual([
      'downstream:checkout>pricing',
      'upstream:edge>checkout',
    ]);
    expect(tagged('search', 3)).toEqual([
      'downstream:search>catalogue-cache',
      'downstream:search>recommendations',
      'upstream:edge>search',
    ]);
  });

  it('reaches each way up to the depth', () => {
    expect(tagged('pricing', 1)).toEqual(['upstream:checkout>pricing']);
    expect(tagged('pricing', 2)).toEqual(['upstream:checkout>pricing', 'upstream:edge>checkout']);
  });

  it('gives no edge for a service the map does not know, or a depth of 0', () => {
    expect(tagged('ghost', 3)).toEqual([]);
    expect(tagged('edge', 0)).toEqual([]);
  });

  it('returns an edge a cycle makes reachable both ways once, as downstream', () => {
    const cycle = ['a>b', 'b>c', 'c>a'].map(edge);
    expect(tagged('a', 5, cycle)).toEqual(['downstream:a>b', 'downstream:b>c', 'downstream:c>a']);
  });
});
