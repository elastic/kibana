/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Edge, EdgeReader } from '../types';
import { crownJewelJob, dailyJob } from './daily_job';
import type { CrownJewelResults } from './daily_job';
import { graphFromTriples } from './graph';
import type { Graph } from './graph';
import { NO_GROUP } from './peer_groups';
import { propagateRisk } from './propagation';
import { readReachingGraph } from './reaching_graph';
import { ScanChanged, sharedPasses } from './shared_passes';
import type { GraphScan, LinkRow } from './shared_passes';

type Triple = readonly [string, string, string];

const KINDS = ['member_of', 'can_read', 'local_admin'];

/** A graph of `nodes` nodes and about `links` links, the same for the same seed. */
const randomTriples = (nodes: number, links: number, seed: number): Triple[] => {
  let state = seed;
  const below = (n: number): number => {
    // A linear congruential step, enough to scatter links.
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % n;
  };
  const name = (i: number): string => `${i % 3 === 0 ? 'user' : 'host'}:${i}`;
  const triples: Triple[] = [];
  // A ring first, so that every node is in the graph.
  for (let i = 0; i < nodes; i++) triples.push([name(i), KINDS[0], name((i + 1) % nodes)]);
  for (let i = 0; i < links; i++) {
    triples.push([name(below(nodes)), KINDS[below(KINDS.length)], name(below(nodes))]);
  }
  return triples;
};

/** The graph as a read of it: every node in its own order, with its links out. */
const scanOf =
  (graph: Graph, changeRow?: (row: LinkRow) => LinkRow): GraphScan =>
  async (idsOnly, row) => {
    const { nodes, fwd, kinds } = graph;
    const give = changeRow ? changeRow(row) : row;
    for (let node = 0; node < graph.nodeCount; node++) {
      const targets: string[] = [];
      const kindsOf: string[] = [];
      if (!idsOnly) {
        for (let e = fwd.offsets[node]; e < fwd.offsets[node + 1]; e++) {
          targets.push(nodes.id(fwd.targets[e]));
          kindsOf.push(kinds[fwd.kinds[e]]);
        }
      }
      give(nodes.id(node), targets, kindsOf);
    }
    return 0;
  };

/** Which nodes share a label, whatever the labels are. */
const partition = (labels: Uint32Array, none?: number): string[] => {
  const members = new Map<number, number[]>();
  labels.forEach((label, node) => {
    if (label !== none) members.set(label, [...(members.get(label) ?? []), node]);
  });
  return [...members.values()].map((nodes) => nodes.join(',')).sort();
};

describe('sharedPasses', () => {
  const graph = graphFromTriples(randomTriples(240, 700, 7), []);
  // One node in 100 is too few on a small graph: every fifth node has a risk of its own.
  const riskSeedOf = (id: string): number => (Number(id.split(':')[1]) % 5 === 0 ? 10 : 0);
  const riskSeeds = Float64Array.from({ length: graph.nodeCount }, (_, node) =>
    riskSeedOf(graph.nodes.id(node))
  );

  it('gives what the algorithms give on the graph held in memory', async () => {
    const inMemory = await dailyJob(graph, [graph.nodes.id(0)], { riskSeeds });
    if (inMemory.outcome !== 'completed') throw new Error('the job did not complete');
    const steps: string[] = [];
    const passes = await sharedPasses(
      scanOf(graph),
      { riskPasses: 20, clusterPasses: 20 },
      { riskSeedOf, capacity: graph.nodeCount, onStepStart: (step) => steps.push(step) }
    );

    expect(passes.nodes.size).toBe(graph.nodeCount);
    expect(passes.links).toBe(graph.edgeCount);
    expect(passes.linksDropped).toBe(0);
    // The same sums in another order: equal to the last digits, not to the last bit.
    passes.risk.forEach((risk, node) => expect(risk).toBeCloseTo(inMemory.risk[node], 9));
    expect([...passes.cluster]).toEqual([...inMemory.cluster]);
    expect([...passes.peerGroup]).toEqual([...inMemory.peerGroup]);
    expect(partition(passes.component)).toEqual(partition(inMemory.component));
    expect(passes.components).toBe(partition(inMemory.component).length);
    // The ids, then the links once for all four, the grouping, then risk's remaining passes.
    expect(steps.slice(0, 3)).toEqual(['pass-0', 'pass-1', 'peer-grouping']);
    expect(passes.linkPasses).toBe(20);
  });

  it('stops risk propagation at the pass the risk settles, the same pass as in memory', async () => {
    const riskTolerance = 0.01;
    const inMemory = await dailyJob(graph, [graph.nodes.id(0)], {
      riskSeeds,
      riskTolerance,
      clusterPasses: 0,
    });
    if (inMemory.outcome !== 'completed') throw new Error('the job did not complete');
    const passes = await sharedPasses(
      scanOf(graph),
      { riskPasses: 20, riskTolerance, clusterPasses: 0 },
      { riskSeedOf }
    );

    expect(passes.riskPasses).toBeGreaterThan(1);
    expect(passes.riskPasses).toBeLessThan(20);
    expect(passes.riskPasses).toBe(inMemory.riskPasses);
    // Once risk is done and nothing else needs the links, they are not read again.
    expect(passes.linkPasses).toBe(passes.riskPasses);
    expect(passes.riskLastChange).toBeLessThanOrEqual(riskTolerance);
    passes.risk.forEach((risk, node) => expect(risk).toBeCloseTo(inMemory.risk[node], 9));
  });

  it('runs every pass when the tolerance is 0', async () => {
    const passes = await sharedPasses(
      scanOf(graph),
      { riskPasses: 7, clusterPasses: 0 },
      { riskSeedOf }
    );

    expect(passes.riskPasses).toBe(7);
    expect(passes.linkPasses).toBe(7);
  });

  it('reads the links once when nothing needs more', async () => {
    const passes = await sharedPasses(scanOf(graph), { riskPasses: 0, clusterPasses: 0 });

    expect(passes.linkPasses).toBe(1);
    expect(passes.steps.map(({ step }) => step)).toEqual(['pass-0', 'pass-1', 'peer-grouping']);
    expect(passes.risk.every((risk) => risk === 0)).toBe(true);
    expect(partition(passes.peerGroup, NO_GROUP).length).toBeGreaterThan(0);
  });

  it('drops a link to an id that is no node, and counts it', async () => {
    const whole = await sharedPasses(scanOf(graph), { riskPasses: 3, clusterPasses: 3 });
    // Every node also lists a node that isn't there, first among its links.
    const withGhosts = scanOf(
      graph,
      (row) => (id, targets, kinds) => row(id, ['ghost:1', ...targets], ['member_of', ...kinds])
    );
    const passes = await sharedPasses(withGhosts, { riskPasses: 3, clusterPasses: 3 });

    expect(passes.linksDropped).toBe(graph.nodeCount);
    expect(passes.links).toBe(graph.edgeCount);
    expect([...passes.risk]).toEqual([...whole.risk]);
    expect([...passes.cluster]).toEqual([...whole.cluster]);
    expect([...passes.peerGroup]).toEqual([...whole.peerGroup]);
    expect([...passes.component]).toEqual([...whole.component]);
  });

  it('stops when a pass reads the nodes in another order', async () => {
    let scans = 0;
    const scan: GraphScan = async (idsOnly, row) => {
      const ids = scans++ === 0 ? ['a', 'b', 'c'] : ['a', 'c', 'b'];
      for (const id of ids) row(id, [], []);
      return 0;
    };

    await expect(sharedPasses(scan, { riskPasses: 1, clusterPasses: 1 })).rejects.toThrow(
      ScanChanged
    );
  });
});

describe('readReachingGraph', () => {
  const triples = randomTriples(240, 500, 11);
  const jewelIds = ['user:0', 'host:100', 'user:201'];
  const whole = graphFromTriples(triples, jewelIds);

  const readerOf = (pageSize: number): EdgeReader & { asked: string[][] } => {
    const asked: string[][] = [];
    return {
      asked,
      async *edgesInto(nodeIds) {
        asked.push([...nodeIds]);
        const into = new Set(nodeIds);
        const edges: Edge[] = triples
          .filter(([, , to]) => into.has(to))
          .map(([fromId, kind, toId]) => ({ fromId, kind, toId }));
        for (let at = 0; at < edges.length; at += pageSize) yield edges.slice(at, at + pageSize);
      },
    };
  };

  /** A node's records by id, so that two graphs with other node numbers compare. */
  const reachById = (graph: Graph, { reach }: CrownJewelResults): Map<string, string[]> => {
    const byId = new Map<string, string[]>();
    for (let node = 0; node < graph.nodeCount; node++) {
      const records = reach
        .records(graph.fwd, node)
        .map(
          ({ jewel, hops, next }) =>
            `${graph.nodes.id(reach.crownJewels[jewel])} in ${hops} by ${graph.nodes.id(next)}`
        );
      if (records.length > 0) byId.set(graph.nodes.id(node), records);
    }
    return byId;
  };

  const linkOf = (graph: Graph, from: number, kind: number, to: number): string =>
    `${graph.nodes.id(from)} ${graph.kinds[kind]} ${graph.nodes.id(to)}`;

  it('reads what reaches the seeds, and gives the crown jewel algorithms what the whole graph gives them', async () => {
    const reader = readerOf(50);
    const read = await readReachingGraph(reader, jewelIds, {
      maxEdgesRead: 1_000_000,
      signal: new AbortController().signal,
    });
    if (read.outcome !== 'completed') throw new Error('the walk did not complete');
    const { graph } = read;
    const onWhole = await crownJewelJob(whole, jewelIds, { picks: 5 });
    const onReaching = await crownJewelJob(graph, undefined, { picks: 5 });

    // The first hop asks for the seeds, and no node is asked for twice.
    expect(reader.asked[0]).toEqual(jewelIds);
    expect(new Set(reader.asked.flat()).size).toBe(reader.asked.flat().length);
    expect(reachById(graph, onReaching)).toEqual(reachById(whole, onWhole));
    expect(onReaching.fixes.pairs).toBe(onWhole.fixes.pairs);
    expect(
      onReaching.fixes.picks.map(({ from, kind, to, gain }) => [
        linkOf(graph, from, kind, to),
        gain,
      ])
    ).toEqual(
      onWhole.fixes.picks.map(({ from, kind, to, gain }) => [linkOf(whole, from, kind, to), gain])
    );
    expect(
      onReaching.chokePoints?.map((row) => [row.nodes, row.choke_links, row.top[0]?.cut])
    ).toEqual(onWhole.chokePoints?.map((row) => [row.nodes, row.choke_links, row.top[0]?.cut]));
  });

  it('stops, with no graph, once more edges than the cap have been read', async () => {
    const read = await readReachingGraph(readerOf(50), jewelIds, {
      maxEdgesRead: 60,
      signal: new AbortController().signal,
    });

    expect(read.outcome).toBe('cap');
    expect(read.edgesRead).toBeGreaterThan(60);
    expect('graph' in read).toBe(false);
  });
});

describe('propagateRisk', () => {
  // A chain: risk moves one hop a pass, and after the last hop nothing changes.
  const chain = graphFromTriples(
    [
      ['a', 'member_of', 'b'],
      ['b', 'member_of', 'c'],
      ['c', 'member_of', 'd'],
    ],
    []
  );
  const seeds = Float64Array.from([10, 0, 0, 0]);

  it('stops after the first pass that changes nothing, with any tolerance above 0', () => {
    const settled = propagateRisk(chain.fwd, chain.rev, seeds, 20, () => {}, 1e-12);
    const all = propagateRisk(chain.fwd, chain.rev, seeds, 20);

    // The seed's risk takes four passes to travel the chain and thin out; the fifth changes nothing.
    expect(settled.passMs).toHaveLength(5);
    expect(settled.lastChange).toBe(0);
    expect(all.passMs).toHaveLength(20);
    expect([...settled.risk]).toEqual([...all.risk]);
  });

  it('stops sooner with a looser tolerance, on risk close to the settled one', () => {
    const graph = graphFromTriples(randomTriples(240, 700, 7), []);
    const start = Float64Array.from({ length: graph.nodeCount }, (_, node) =>
      node % 5 === 0 ? 10 : 0
    );
    const loose = propagateRisk(graph.fwd, graph.rev, start, 200, () => {}, 0.01);
    const tight = propagateRisk(graph.fwd, graph.rev, start, 200, () => {}, 0.0001);

    expect(loose.passMs.length).toBeLessThan(tight.passMs.length);
    expect(tight.passMs.length).toBeLessThan(200);
    const largest = Math.max(...tight.risk);
    loose.risk.forEach((risk, node) =>
      expect(Math.abs(risk - tight.risk[node])).toBeLessThan(0.1 * largest)
    );
  });
});
