/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Every long loop of the package gives the event loop a turn once its slice is spent, as
 * `@kbn/graph-algorithms`'s do, and gives the answer it gives when it runs straight through, bit
 * for bit. An abort stops the work at its next turn.
 */
import assert from 'node:assert/strict';
import { weakComponentsSteps, weakComponents } from './components';
import { DAILY_PEERS, dailyJob } from './daily_job';
import type { DailyOutcome } from './daily_job';
import {
  chokePoints,
  chokePointsSteps,
  DomScratch,
  dominatorBuffers,
  dominators,
  dominatorTree,
} from './dominators';
import { NO_BUDGET, eventLoopBudget, runWithin } from './event_loop_budget';
import type { EventLoopBudget, Steps } from './event_loop_budget';
import { fixRounds, graphOrder, greedyFixes } from './fixes';
import { graphBuilder } from './graph';
import type { Graph } from './graph';
import { ReachIndex } from './node_reach';
import { peerGroups, peerGroupsSteps } from './peer_groups';
import {
  hashedRiskSeeds,
  labelPropagation,
  labelPropagationSteps,
  propagateRisk,
  propagateRiskSteps,
} from './propagation';
import { SplitMix64 } from './rng';
import { reverseWalk, walk, walkBuffers, WalkScratch, walkSteps } from './walk';

/** A random graph large enough that every algorithm's loops pass many slices: a chain so every node reaches node 0, and random links. */
function bigGraph(nodes: number, seed = 7): Graph {
  const rng = new SplitMix64(seed);
  const b = graphBuilder();
  const ids = Array.from({ length: nodes }, (_, i) =>
    b.intern(`n${String(i).padStart(6, '0')}`, {
      subType: i % 3 === 0 ? 'user' : 'group',
      crownJewel: i < 3,
    })
  );
  const kinds = ['member_of', 'admin_to', 'assumes'];
  for (let i = 1; i < nodes; i++) b.addEdge(ids[i], kinds[i % 3], ids[rng.below(i)]);
  for (let i = 0; i < 2 * nodes; i++)
    b.addEdge(ids[rng.below(nodes)], kinds[rng.below(3)], ids[rng.below(nodes)]);
  return b.build();
}

const GRAPH = bigGraph(20_000);

/** Run `steps` with a slice of 0 ms, counting the event loop's turns while it runs. */
async function paused<T>(
  steps: (budget: EventLoopBudget) => Steps<T, unknown>
): Promise<{ value: T; turns: number }> {
  const budget = eventLoopBudget(new AbortController().signal, 0);
  let turns = 0;
  let running = true;
  const tick = () => {
    turns++;
    if (running) setImmediate(tick);
  };
  setImmediate(tick);
  try {
    return { value: await runWithin(steps(budget), budget), turns };
  } finally {
    running = false;
  }
}

const completed = (outcome: DailyOutcome) => {
  if (outcome.outcome !== 'completed')
    throw new Error(`the job stopped at its cap: ${JSON.stringify(outcome)}`);
  return outcome;
};

describe('each algorithm pauses within its budget and gives the same answer', () => {
  const g = GRAPH;
  const jewel = g.nodes.crownJewels()[0];

  it('walk', async () => {
    const want = walk(g.rev, [jewel], g.rank, new WalkScratch(g.nodeCount));
    const got = await paused((b) =>
      walkSteps(g.rev, [jewel], g.rank, new WalkScratch(g.nodeCount), b)
    );
    assert.ok(got.turns > 1, `${got.turns} turns`);
    assert.deepEqual(
      [got.value.nodes, got.value.parents, got.value.levelStarts, got.value.edgesRead],
      [want.nodes, want.parents, want.levelStarts, want.edgesRead]
    );
  });

  it('reverseWalk and dominatorTree, async with a budget as in @kbn/graph-algorithms', async () => {
    const budget = eventLoopBudget(new AbortController().signal, 0);
    const found = await reverseWalk(g, jewel, walkBuffers(g), budget);
    assert.deepEqual(found.nodes, walk(g.rev, [jewel], g.rank, new WalkScratch(g.nodeCount)).nodes);
    const tree = await dominatorTree(g, jewel, dominatorBuffers(g), budget);
    const want = dominators(g.rev, g.fwd, jewel, new DomScratch(g.nodeCount));
    assert.deepEqual([tree.order, tree.idom], [want.order, want.idom]);
    // Without a budget they run straight through.
    assert.deepEqual((await reverseWalk(g, jewel, walkBuffers(g))).nodes, found.nodes);
  });

  it('choke points', async () => {
    const want = chokePoints(g, jewel, new DomScratch(g.nodeCount));
    const got = await paused((b) => chokePointsSteps(g, jewel, new DomScratch(g.nodeCount), b));
    assert.ok(got.turns > 1, `${got.turns} turns`);
    assert.deepEqual(
      [got.value.dominators.idom, got.value.cut, got.value.links.edge],
      [want.dominators.idom, want.cut, want.links.edge]
    );
  });

  it('the walks back from every crown jewel', async () => {
    const jewels = g.nodes.crownJewels();
    const want = ReachIndex.walkBack(g, jewels);
    const got = await paused((b) => ReachIndex.walkBackSteps(g, jewels, () => {}, b));
    assert.ok(got.turns > 1, `${got.turns} turns`);
    assert.deepEqual(
      [got.value.offsets, got.value.hops, got.value.next],
      [want.offsets, want.hops, want.next]
    );
  });

  it('the fixes', async () => {
    const jewels = g.nodes.crownJewels();
    const want = greedyFixes(g, jewels, 3, graphOrder(g));
    const got = await paused((b) => fixRounds(g, jewels, 3, graphOrder(g), undefined, b));
    assert.ok(got.turns > 1, `${got.turns} turns`);
    assert.deepEqual(got.value, want);
  });

  it('risk propagation and clusters', async () => {
    const seeds = hashedRiskSeeds(g.nodes);
    const risk = await paused((b) => propagateRiskSteps(g.fwd, g.rev, seeds, 5, () => {}, b));
    assert.ok(risk.turns > 1, `${risk.turns} turns`);
    assert.deepEqual(risk.value.risk, propagateRisk(g.fwd, g.rev, seeds, 5).risk);
    const clusters = await paused((b) =>
      labelPropagationSteps(g.fwd, g.rev, g.rank, 5, () => {}, b)
    );
    assert.ok(clusters.turns > 1, `${clusters.turns} turns`);
    assert.deepEqual(clusters.value.label, labelPropagation(g.fwd, g.rev, g.rank, 5).label);
  });

  it('peer groups', async () => {
    const want = peerGroups(g, DAILY_PEERS);
    const got = await paused((b) => peerGroupsSteps(g, DAILY_PEERS, b));
    assert.ok(got.turns > 1, `${got.turns} turns`);
    assert.deepEqual(
      [got.value.group, got.value.signatures, got.value.nodeHash],
      [want.group, want.signatures, want.nodeHash]
    );
  });

  it('components', async () => {
    const got = await paused((b) => weakComponentsSteps(g.fwd, b));
    assert.ok(got.turns > 1, `${got.turns} turns`);
    assert.deepEqual(got.value.label, weakComponents(g.fwd).label);
  });
});

describe('dailyJob within a budget', () => {
  it('lets timers run while it works, and gives what it gives with no budget, bit for bit', async () => {
    const want = completed(
      await dailyJob(GRAPH, undefined, { picks: 2, riskPasses: 3, clusterPasses: 3 })
    );
    let timers = 0;
    const timer = setInterval(() => timers++, 0);
    const got = completed(
      await dailyJob(GRAPH, undefined, {
        picks: 2,
        riskPasses: 3,
        clusterPasses: 3,
        budget: eventLoopBudget(new AbortController().signal, 0),
      })
    );
    clearInterval(timer);
    assert.ok(timers > 1, `${timers} timers fired during the job`);
    for (const key of ['risk', 'cluster', 'peerGroup', 'component'] as const)
      assert.deepEqual(got[key], want[key], key);
    assert.deepEqual(
      [got.reach.offsets, got.reach.hops, got.reach.next],
      [want.reach.offsets, want.reach.hops, want.reach.next]
    );
    assert.deepEqual(
      [got.fixes, got.chokePoints?.map((row) => ({ ...row, ms: 0 }))],
      [want.fixes, want.chokePoints?.map((row) => ({ ...row, ms: 0 }))]
    );
  });

  it('stops at its next turn once aborted, and never resolves a partial result', async () => {
    const control = new AbortController();
    setImmediate(() => control.abort());
    await assert.rejects(
      dailyJob(GRAPH, undefined, { budget: eventLoopBudget(control.signal, 0) }),
      { name: 'AbortError' }
    );
  });

  it('with no budget never gives the event loop a turn', async () => {
    let turns = 0;
    setImmediate(() => turns++);
    completed(
      await dailyJob(GRAPH, undefined, {
        picks: 1,
        riskPasses: 1,
        clusterPasses: 1,
        budget: NO_BUDGET,
      })
    );
    assert.equal(turns, 0);
  });
});
