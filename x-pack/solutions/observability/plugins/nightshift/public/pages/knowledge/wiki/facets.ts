/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import type { LearnedInKind } from '@kbn/nightshift-investigations-plugin/common';
import { confidenceOf, type ConfidenceLevel } from './confidence';
import { learnMethodsOf, learnedInIdsOf, learnedInKindsOf } from './learned_in';
import {
  matchesQuery,
  nameKey,
  relatedScope,
  serviceNodeId,
  teamScope,
  type KnowledgeGraph,
  type KnowledgeNode,
  type KnowledgeNodeKind,
} from './knowledge_graph';

/**
 * Every way to narrow the wiki. The dropdowns set the first four; search pills can set any.
 * Values for one key are OR'd, different keys are AND'd.
 */
export const FILTER_KEYS = [
  'type',
  'team',
  'service',
  'owner',
  'source',
  'connector',
  'learned_in',
  'learned_in_kind',
  'learn_method',
  'confidence',
  'status',
  'tag',
  'title',
  'text',
  'related',
  'record',
  'state',
] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
export type FilterValues = Partial<Record<FilterKey, string[]>>;

/** Several selected values of one key: any of them (union) or all of them (intersection). */
export type MatchMode = 'any' | 'all';
export type MatchModes = Partial<Record<FilterKey, MatchMode>>;

/** The keys where an entry can have several values, so "all of them" means something. */
export const MULTI_VALUED_KEYS: readonly FilterKey[] = [
  'team',
  'service',
  'source',
  'connector',
  'learned_in',
  'learn_method',
];

/**
 * The value that stands for "has none": the "No team" group, and the filter it applies. Entries
 * with no value on a dimension are found with it.
 */
export const NO_VALUE = '__other__';

/** The dimensions the composition strip can group by. */
export type Dimension =
  | 'type'
  | 'team'
  | 'service'
  | 'confidence'
  | 'source'
  | 'connector'
  | 'tag'
  | 'learned_in'
  | 'learn_method';
export const DIMENSIONS: readonly Dimension[] = [
  'type',
  'team',
  'service',
  'confidence',
  'source',
  'connector',
  'tag',
  'learned_in',
  'learn_method',
];

export interface Breakdown {
  count: number;
  high: number;
  medium: number;
  low: number;
}

export interface WikiScope {
  /** An entry: it and what it links to. */
  related?: string;
  /** Services that are only ownership records, with nothing written about them. */
  showEmpty: boolean;
  /** Only these entries: the set the relationships view shows, whatever other filters say. */
  only?: ReadonlySet<string>;
}

export const RUNBOOK_KINDS: ReadonlySet<KnowledgeNodeKind> = new Set(['runbook', 'decision_tree']);

const isOwnerOnly = (kind: KnowledgeNodeKind) => kind === 'team' || kind === 'service';

/**
 * True when something besides ownership is known about a service: it has a wiki page of its own
 * (an import writes one for each service it reads), investigations, or linked knowledge.
 */
export const hasKnowledge = (graph: KnowledgeGraph, node: KnowledgeNode): boolean =>
  node.kind !== 'service' ||
  node.pageId !== undefined ||
  node.investigations > 0 ||
  [...(graph.neighbours.get(node.id) ?? [])].some(
    (id) => !isOwnerOnly(graph.byId.get(id)?.kind ?? 'service')
  );

/** The wiki status words people search by. */
export const statusOf = (node: KnowledgeNode): string | undefined =>
  node.certainty === 'confirmed'
    ? 'confirmed'
    : node.certainty === 'unconfirmed'
      ? 'tentative'
      : undefined;

export interface FacetIndex {
  /** The teams whose scope holds each node. */
  teamsOf: Map<string, string[]>;
  /** The teams that own each service. */
  ownersOf: Map<string, string[]>;
  /** The services each node is about: a service itself, or the services an entry links to. */
  servicesOf: Map<string, string[]>;
  levelOf: Map<string, ConfidenceLevel>;
}

/** Work done once per graph, so filtering and counting stay cheap as people click. */
export const buildFacetIndex = (graph: KnowledgeGraph, teams: Team[]): FacetIndex => {
  const teamsOf = new Map<string, string[]>();
  const ownersOf = new Map<string, string[]>();
  for (const team of teams) {
    for (const id of teamScope(graph, team.slug)) {
      teamsOf.set(id, [...(teamsOf.get(id) ?? []), team.slug]);
    }
    for (const owned of team.services) {
      const id = serviceNodeId(owned.name);
      ownersOf.set(id, [...new Set([...(ownersOf.get(id) ?? []), team.slug])]);
    }
  }
  const levelOf = new Map(graph.nodes.map((node) => [node.id, confidenceOf(node).level]));
  const servicesOf = new Map<string, string[]>();
  for (const node of graph.nodes) {
    if (node.kind === 'service') {
      servicesOf.set(node.id, [node.service ?? node.label]);
    } else if (node.kind !== 'team') {
      const services = [...(graph.neighbours.get(node.id) ?? [])]
        .map((id) => graph.byId.get(id))
        .filter((neighbour): neighbour is KnowledgeNode => neighbour?.kind === 'service')
        .map((service) => service.service ?? service.label);
      if (services.length > 0) {
        servicesOf.set(node.id, services);
      }
    }
  }
  return { teamsOf, ownersOf, servicesOf, levelOf };
};

/** The values a node has on a strip dimension: a node can sit with several teams or sources. */
export const valuesOf = (
  index: FacetIndex,
  node: KnowledgeNode,
  dimension: Dimension
): string[] => {
  switch (dimension) {
    case 'service':
      return index.servicesOf.get(node.id) ?? [];
    case 'type':
      return [node.kind];
    case 'team':
      return index.teamsOf.get(node.id) ?? [];
    case 'confidence':
      return [index.levelOf.get(node.id) ?? 'low'];
    case 'source':
      return node.sources ?? [];
    case 'connector':
      return node.connectors ?? [];
    case 'tag':
      return node.tags ?? [];
    case 'learned_in':
      return learnedInIdsOf(node, node.foundIn);
    case 'learn_method':
      return learnMethodsOf(node, node.foundIn);
  }
};

/** Whether one filter value holds for a node. */
export const matchesValue = (
  graph: KnowledgeGraph,
  index: FacetIndex,
  node: KnowledgeNode,
  key: FilterKey,
  value: string
): boolean => {
  switch (key) {
    case 'type':
    case 'team':
    case 'service':
    case 'confidence':
    case 'source':
    case 'connector':
    case 'tag':
    case 'learned_in':
    case 'learn_method':
      return value === NO_VALUE
        ? valuesOf(index, node, key).length === 0
        : valuesOf(index, node, key).includes(value);
    case 'learned_in_kind':
      return learnedInKindsOf(node, node.foundIn).includes(value as LearnedInKind);
    case 'related':
      return relatedScope(graph, value).has(node.id);
    case 'record':
      // `record:none` is "Not in Teams / Services yet".
      return (
        (node.kind === 'team' || node.kind === 'service') &&
        (value === 'none' ? node.record === 'none' : node.record === value)
      );
    case 'state':
      // Only teams and services have one; other types never match a state filter.
      return node.state === value;
    case 'owner':
      return node.kind === 'service' && (index.ownersOf.get(node.id) ?? []).includes(value);
    case 'status':
      return statusOf(node) === value;
    case 'title':
      return node.label.toLowerCase().includes(value.toLowerCase());
    case 'text':
      return matchesQuery(node, value);
  }
};

/**
 * Search over the graph with drill-down counts: every number is how many of the entries on screen
 * (all filters applied, including the section's own) have that value. Values chosen under one key
 * are ORed unless its mode is "all", which asks for entries that have every one of them.
 */
export const createFacets = (
  graph: KnowledgeGraph,
  index: FacetIndex,
  filters: FilterValues,
  scope: WikiScope,
  modes: MatchModes = {}
) => {
  const related = scope.related ? relatedScope(graph, scope.related) : undefined;
  const base = graph.nodes.filter(
    (node) =>
      (!related || related.has(node.id)) &&
      (!scope.only || scope.only.has(node.id)) &&
      (scope.showEmpty || hasKnowledge(graph, node))
  );

  const passes = (node: KnowledgeNode, skip?: FilterKey) =>
    FILTER_KEYS.every((key) => {
      const values = filters[key] ?? [];
      if (key === skip || values.length === 0) {
        return true;
      }
      const test = (value: string) => matchesValue(graph, index, node, key, value);
      return modes[key] === 'all' && MULTI_VALUED_KEYS.includes(key)
        ? values.every(test)
        : values.some(test);
    });

  const matching = base.filter((node) => passes(node));

  /** Per value: how many of the current results have it, and how sure we are about them. */
  const breakdownFor = (dimension: Dimension): Map<string, Breakdown> => {
    const breakdown = new Map<string, Breakdown>();
    for (const node of matching) {
      const level = index.levelOf.get(node.id) ?? 'low';
      for (const value of new Set(valuesOf(index, node, dimension))) {
        const entry = breakdown.get(value) ?? { count: 0, high: 0, medium: 0, low: 0 };
        entry.count += 1;
        entry[level] += 1;
        breakdown.set(value, entry);
      }
    }
    return breakdown;
  };

  const countsFor = (dimension: Dimension): Map<string, number> =>
    new Map([...breakdownFor(dimension)].map(([value, entry]) => [value, entry.count]));

  /** How many entries a key/value would give, OR'd with that key's other values. */
  const countWith = (key: FilterKey, value: string): number =>
    base.filter((node) => passes(node, key) && matchesValue(graph, index, node, key, value)).length;

  return { base, matching, breakdownFor, countsFor, countWith };
};

/** Options with results first, by count; options that would give nothing last. */
export const sortOptions = <Value extends string>(
  options: readonly Value[],
  counts: Map<string, number>
): Value[] =>
  [...options].sort((a, b) => {
    const countA = counts.get(a) ?? 0;
    const countB = counts.get(b) ?? 0;
    return Number(countB > 0) - Number(countA > 0) || countB - countA;
  });

/** Service names, normalised, for "owner" and "service" suggestions. */
export const serviceKey = nameKey;

/** What can be grouped by. */
/** What the list, the strip and Explore group by: Learn method, not each run (Learned in filters). */
export type GroupDimension = Exclude<Dimension, 'learned_in'>;
export const GROUP_DIMENSIONS: readonly GroupDimension[] = DIMENSIONS.filter(
  (dimension): dimension is GroupDimension => dimension !== 'learned_in'
);

/**
 * The facets the wiki shows. While the relationships view is on, the set is the entry and its
 * neighbours whatever the other filters say (they are paused, not dropped), so the counts and the
 * stats follow that set; without it, the filters apply as usual.
 */
export const createViewFacets = (
  graph: KnowledgeGraph,
  index: FacetIndex,
  filters: FilterValues,
  scope: WikiScope,
  modes: MatchModes,
  relationshipIds?: ReadonlySet<string>
) =>
  relationshipIds
    ? createFacets(graph, index, {}, { ...scope, only: relationshipIds }, {})
    : createFacets(graph, index, filters, scope, modes);
