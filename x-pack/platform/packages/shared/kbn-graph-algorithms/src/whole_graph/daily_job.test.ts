/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The daily job in memory: A2 to A8 on one graph, in the order `daily-a2-a8` runs them. Each
 * algorithm's own tests are its oracle; the job's oracle against Rust is in the co-processor's
 * `test/packageDaily.test.ts`, which checks the written bytes against Rust's.
 */
import assert from 'node:assert/strict';
import { dailyJob, runDaily } from './daily_job';
import type { DailyOutcome } from './daily_job';
import { EdgeList } from './edge_list';
import type { DailyResults } from './daily_job';
import { graphFromTriples } from './graph';
import type { Graph } from './graph';
import { NO_GROUP } from './peer_groups';
import type { EdgeReader, ResultsWriter } from './types';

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
  ['printer', 'x', 'queue'],
];

/** The results of a job that ran to its end. */
const completed = (outcome: DailyOutcome) => {
  if (outcome.outcome !== 'completed')
    throw new Error(`the job stopped at its cap: ${JSON.stringify(outcome)}`);
  return outcome;
};

describe('dailyJob', () => {
  it('walks back from the marked crown jewels, and gives every node every whole-graph result', async () => {
    const graph = graphFromTriples(AD, ['da']);
    const found = completed(await dailyJob(graph));
    const n = graph.nodeCount;
    assert.deepEqual(found.jewels.map(graph.nameOf), ['da']);
    // A2: every node of the AD chain reaches da, each with one record.
    assert.equal(found.reach.recordCount, 8);
    assert.equal(found.reach.recordCountOf(graph.idOf('printer')!), 0);
    assert.equal(found.reach.hops[found.reach.offsets[graph.idOf('tn')!]], 5);
    // A3: the choke points of the fixes' first round, one row per crown jewel.
    assert.equal(found.chokePoints?.length, 1);
    assert.ok(found.chokePoints![0].choke_links > 0);
    // A7: the first fix cuts the most pairs.
    assert.ok(found.fixes.picks.length > 0);
    assert.equal(found.fixes.pairs, 8);
    // A4 to A6: one value per node.
    for (const values of [found.risk, found.cluster, found.peerGroup, found.component])
      assert.equal(values.length, n);
    assert.equal(
      found.peerGroup[graph.idOf('da')!],
      NO_GROUP,
      'a node with no link out has no group'
    );
    // A8: the AD chain and the printer.
    assert.equal(new Set(found.component).size, 2);
    assert.equal(found.component[graph.idOf('printer')!], found.component[graph.idOf('queue')!]);
  });

  it('takes crown jewels by id, and refuses one that is not a node', async () => {
    const graph = graphFromTriples(AD, ['da']);
    assert.deepEqual(completed(await dailyJob(graph, ['ws'])).jewels.map(graph.nameOf), ['ws']);
    await assert.rejects(dailyJob(graph, ['nobody']), /crown jewel nobody is not a node/);
  });

  it('leaves the choke points out when asked, and takes the risk seeds it is given', async () => {
    const graph = graphFromTriples(AD, ['da']);
    const seeds = new Float64Array(graph.nodeCount);
    seeds[graph.idOf('tn')!] = 1;
    const found = completed(
      await dailyJob(graph, undefined, {
        chokePoints: false,
        picks: 1,
        riskSeeds: seeds,
        riskPasses: 1,
      })
    );
    assert.equal(found.chokePoints, null);
    assert.equal(found.fixes.picks.length, 1);
    assert.ok(found.risk[graph.idOf('hd')!] > 0, 'one pass moves risk one link');
    assert.equal(found.risk[graph.idOf('da')!], 0);
  });

  it('calls back after each step, by name, in order', async () => {
    const names: string[] = [];
    await dailyJob(graphFromTriples(AD, ['da']), undefined, {
      onStep: (name) => void names.push(name),
    });
    assert.deepEqual(names, [
      'crown-jewel-walks',
      'fixes',
      'risk-propagation',
      'clusters',
      'peer-groups',
      'components',
    ]);
  });
});

describe('the cap', () => {
  it('stops before any step on a graph past it, with the counts, and never gives results', async () => {
    const graph = graphFromTriples(AD, ['da']);
    const names: string[] = [];
    const onStep = (name: string) => void names.push(name);
    assert.deepEqual(await dailyJob(graph, undefined, { maxNodes: graph.nodeCount - 1, onStep }), {
      outcome: 'cap',
      nodesRead: graph.nodeCount,
      edgesRead: graph.edgeCount,
    });
    assert.deepEqual(
      await dailyJob(graph, undefined, { maxEdgesRead: graph.edgeCount - 1, onStep }),
      { outcome: 'cap', nodesRead: graph.nodeCount, edgesRead: graph.edgeCount }
    );
    assert.deepEqual(names, []);
    assert.equal(
      (
        await dailyJob(graph, undefined, {
          maxNodes: graph.nodeCount,
          maxEdgesRead: graph.edgeCount,
        })
      ).outcome,
      'completed'
    );
  });

  it('runDaily stops at the read, and the writer is never called', async () => {
    const built = graphFromTriples(AD, ['da']);
    const reader: EdgeReader = {
      readNodes: async () => built.nodes,
      readEdges: async () => ({ kinds: [...built.kinds], edges: edgesOf(built) }),
    };
    const writer: ResultsWriter<number> = {
      write: async () => {
        throw new Error('not called');
      },
    };
    assert.deepEqual(await runDaily(reader, writer, undefined, { maxEdgesRead: 3 }), {
      outcome: 'cap',
      nodesRead: built.nodeCount,
      edgesRead: built.edgeCount,
    });
  });
});

describe('runDaily', () => {
  it('reads the graph from a reader, runs the job and hands every result to a writer once', async () => {
    const built = graphFromTriples(AD, ['da']);
    const reader: EdgeReader = {
      readNodes: async () => built.nodes,
      readEdges: async () => ({ kinds: [...built.kinds], edges: edgesOf(built) }),
    };
    const written: [Graph, DailyResults][] = [];
    const writer: ResultsWriter<number> = {
      write: async (graph, results) => (written.push([graph, results]), graph.nodeCount),
    };
    const run = await runDaily(reader, writer);
    assert.equal(run.outcome, 'completed');
    if (run.outcome !== 'completed') return;
    const { graph, results, written: stats } = run;
    assert.equal(written.length, 1);
    assert.equal(written[0][1], results);
    assert.equal(stats, graph.nodeCount);
    assert.equal(results.reach.recordCount, 8);
  });
});

/** The links of a graph again as an edge list, as a reader gives them. */
function edgesOf(graph: Graph) {
  const edges = new EdgeList();
  for (let v = 0; v < graph.nodeCount; v++)
    for (let e = graph.outOffsets[v]; e < graph.outOffsets[v + 1]; e++)
      edges.push(v, graph.outTargets[e], graph.outKinds[e]);
  return edges;
}
