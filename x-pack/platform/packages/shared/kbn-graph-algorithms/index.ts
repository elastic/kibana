/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export { eventLoopBudget } from './src/event_loop_budget';
export type { EventLoopBudget } from './src/event_loop_budget';
export { multiSeedWalk } from './src/multi_seed_walk';
export type {
  ChokeLink,
  ChokeNode,
  ChokePoints,
  Edge,
  EdgeReader,
  MultiSeedWalkOptions,
  MultiSeedWalkResult,
  NodeReach,
  NodeSeedCount,
  SeedCompute,
  SeedReach,
  WalkHop,
} from './src/types';

// The whole graph held in memory, for the algorithms that need every node (A2 to A8 as one daily
// job), ported from the PleXus co-processor. Its reader reads the graph once, where multiSeedWalk
// reads only what reaches its seeds, so its types are exported under names of their own.
export { crownJewelJob, dailyJob, DAILY_PEERS } from './src/whole_graph/daily_job';
export type {
  CrownJewelJobOptions,
  CrownJewelResults,
  DailyJobOptions,
  DailyOutcome,
  DailyResults,
  DailyStep,
} from './src/whole_graph/daily_job';
export { readGraph } from './src/whole_graph/read_graph';
export type { ReadOutcome } from './src/whole_graph/read_graph';
export { NodeTable } from './src/whole_graph/id_table';
export type { NodeId } from './src/whole_graph/id_table';
export { EdgeList } from './src/whole_graph/edge_list';
export { graphFromTriples } from './src/whole_graph/graph';
export type { Graph as WholeGraph } from './src/whole_graph/graph';
export { NO_GROUP } from './src/whole_graph/peer_groups';
export type { PeerRule } from './src/whole_graph/peer_groups';
export type { JewelChoke } from './src/whole_graph/choke_points';
export type { Fix, Fixes } from './src/whole_graph/fixes';
export type { ReachIndex } from './src/whole_graph/node_reach';
export type { Capped, GraphLimits, EdgeReader as WholeGraphReader } from './src/whole_graph/types';

// The same algorithms with the graph left where it is stored: the crown jewel algorithms on the
// part of the graph a walk back reads hop by hop, and the whole-graph ones over reads of the graph.
export { readReachingGraph } from './src/whole_graph/reaching_graph';
export type { ReachingGraph, ReachingGraphOptions } from './src/whole_graph/reaching_graph';
export { LinksPastCap, ScanChanged, sharedPasses } from './src/whole_graph/shared_passes';
export type {
  GraphScan,
  LinkRow,
  SharedPassesOptions,
  SharedPassesParams,
  SharedPassesResult,
  SharedPassesStep,
} from './src/whole_graph/shared_passes';
