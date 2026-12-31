/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DependencyEdgeKind } from '../../../common/dependency_map';
import type { JoinDependencies, JoinEvent, JoinSignal } from '../../../common/join_candidates';
import { GROUNDING_BOUNDS } from '../grounding/grounding_limits';
import { getNodes } from '../triage/joins/get_nodes';

/**
 * Dependency edges around a signal's nodes, where `from` depends on `to`; `omitted_edges` counts
 * the ones cut to fit the size budget.
 */
export interface CaseTopology extends Pick<JoinDependencies, 'coverage' | 'reason'> {
  roots: string[];
  edges: Array<{ from: string; to: string; kind: DependencyEdgeKind }>;
  omitted_edges: number;
}

/** Keep direct edges first, then earlier signals' edges to the same dependencies in this source. */
export const buildCaseTopology = ({
  signal,
  openEvents,
  dependencies,
}: {
  signal: JoinSignal;
  openEvents: readonly JoinEvent[];
  dependencies: JoinDependencies;
}): CaseTopology | undefined => {
  const { coverage, reason, edges } = dependencies;
  const roots = getNodes(signal);
  const direct = edges.filter(
    ({ source, target }) => roots.includes(source) || roots.includes(target)
  );
  const targets = new Set(
    direct.filter(({ source }) => roots.includes(source)).map(({ target }) => target)
  );
  const earlier = new Set(
    openEvents.flatMap(({ members }) =>
      members.filter((member) => member.source_id === signal.source_id).flatMap(getNodes)
    )
  );
  const shared = edges.filter(
    ({ source, target }) =>
      earlier.has(source) &&
      targets.has(target) &&
      !roots.includes(source) &&
      !roots.includes(target)
  );
  const topology: CaseTopology = {
    roots,
    coverage,
    ...(reason ? { reason } : {}),
    edges: [],
    omitted_edges: direct.length + shared.length,
  };
  if (JSON.stringify(topology).length > GROUNDING_BOUNDS.max_result_chars) {
    return undefined;
  }
  for (const { source, target, kind } of [...direct, ...shared]) {
    topology.edges.push({ from: source, to: target, kind });
    topology.omitted_edges--;
    if (JSON.stringify(topology).length > GROUNDING_BOUNDS.max_result_chars) {
      topology.edges.pop();
      topology.omitted_edges++;
      break;
    }
  }
  return topology;
};
