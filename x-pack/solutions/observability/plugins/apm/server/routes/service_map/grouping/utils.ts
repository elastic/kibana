/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceGroupingStrategy, ServiceMapGroup } from '@kbn/apm-types';
import type { WeightedEdge } from './types';

/** Orders by code unit, the same on every machine whatever its locale. */
export function compareNames(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Lists each group once, in the order its first service appears, told apart by `id`.
 * `assignment[i]` is the index in `groups` of `services[i]`.
 */
export function assignGroups({
  services,
  groupOf,
}: {
  services: readonly string[];
  groupOf: (service: string) => ServiceMapGroup;
}): Pick<ServiceGroupingStrategy, 'groups' | 'assignment'> {
  const groups: ServiceMapGroup[] = [];
  const indexById = new Map<string, number>();
  const assignment = services.map((service) => {
    const group = groupOf(service);
    const known = indexById.get(group.id);
    if (known !== undefined) {
      return known;
    }
    indexById.set(group.id, groups.length);
    groups.push(group);
    return groups.length - 1;
  });
  return { groups, assignment };
}

/** The number of services in each group, by group number. */
export function groupSizes(groups: ReadonlyMap<string, number>): Map<number, number> {
  const sizes = new Map<number, number>();
  for (const group of groups.values()) {
    sizes.set(group, (sizes.get(group) ?? 0) + 1);
  }
  return sizes;
}

/**
 * Newman modularity at resolution 1: how much more weight stays inside groups than chance gives.
 * Edges with a service missing from `groups` are left out.
 */
export function computeGroupingModularity({
  groups,
  edges,
}: {
  groups: ReadonlyMap<string, number>;
  edges: readonly WeightedEdge[];
}): number {
  let total = 0;
  let inside = 0;
  const groupDegree = new Map<number, number>();
  for (const { source, target, weight } of edges) {
    const a = groups.get(source);
    const b = groups.get(target);
    if (a === undefined || b === undefined) {
      continue;
    }
    total += weight;
    if (a === b) {
      inside += weight;
    }
    groupDegree.set(a, (groupDegree.get(a) ?? 0) + weight);
    groupDegree.set(b, (groupDegree.get(b) ?? 0) + weight);
  }
  if (total === 0) {
    return 0;
  }
  let expected = 0;
  for (const degree of groupDegree.values()) {
    expected += (degree / (2 * total)) ** 2;
  }
  return inside / total - expected;
}

/** Share of the weight of the edges between grouped services that stays inside a group. */
export function computeGroupingLocality({
  groups,
  edges,
}: {
  groups: ReadonlyMap<string, number>;
  edges: readonly WeightedEdge[];
}): number {
  let total = 0;
  let inside = 0;
  for (const { source, target, weight } of edges) {
    const a = groups.get(source);
    const b = groups.get(target);
    if (a === undefined || b === undefined) {
      continue;
    }
    total += weight;
    if (a === b) {
      inside += weight;
    }
  }
  return total ? inside / total : 0;
}

/** Entropy of the group sizes over its maximum: 1 when every group is the same size. */
export function computeGroupingBalance({
  sizes,
  covered,
}: {
  sizes: readonly number[];
  /** The services in these groups, the sum of `sizes`. */
  covered: number;
}): number {
  if (sizes.length < 2) {
    return 0;
  }
  let entropy = 0;
  for (const size of sizes) {
    const share = size / covered;
    entropy -= share * Math.log(share);
  }
  return entropy / Math.log(sizes.length);
}

/** The edges whose services are both among the given ones. */
export function edgesBetween({
  edges,
  services,
}: {
  edges: readonly WeightedEdge[];
  services: ReadonlySet<string>;
}): WeightedEdge[] {
  return edges.filter(({ source, target }) => services.has(source) && services.has(target));
}

/**
 * Checks every edge is one the grouping steps can use: both services among the given ones, not a
 * service calling itself, and a positive weight. Throws on the first that isn't.
 *
 * Edges should reach this function already clean: `getCallGraphEdges` drops calls to the service
 * itself and pairs with no calls, and callers keep only the edges between the services they group
 * with `edgesBetween`. A bad edge here means a caller has a bug, not that the data is unusual.
 *
 * Such an edge wouldn't fail on its own. One to a service not being grouped gives `NaN` gains in
 * community detection and pulls an outside service into a piece of the call graph, one from a
 * service to itself counts it as its own neighbour, and one with no weight joins services that
 * never call each other. In the end, each would silently give wrong groups, so this throws instead,
 * to make the bug loud: grouping fails and the map shows ungrouped.
 */
export function verifyEdges({
  edges,
  services,
}: {
  edges: readonly WeightedEdge[];
  services: ReadonlySet<string>;
}): void {
  for (const { source, target, weight } of edges) {
    if (!services.has(source) || !services.has(target)) {
      throw new Error(`Edge ${source} - ${target} has a service that isn't being grouped`);
    }
    if (source === target) {
      throw new Error(`Edge ${source} - ${target} connects a service to itself`);
    }
    if (!(weight > 0)) {
      throw new Error(`Edge ${source} - ${target} has weight ${weight}, not a positive number`);
    }
  }
}
