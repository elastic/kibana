/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { confidenceOf, type ConfidenceLevel } from './confidence';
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
  'confidence',
  'status',
  'tag',
  'title',
  'text',
] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
export type FilterValues = Partial<Record<FilterKey, string[]>>;

/** The dimensions the composition strip can group by. */
export type Dimension = 'type' | 'team' | 'service' | 'confidence' | 'source';
export const DIMENSIONS: readonly Dimension[] = ['type', 'team', 'service', 'confidence', 'source'];

export type WikiTabId = 'all' | 'review' | 'new';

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
  /** Services that have no runbook or decision tree. */
  gap?: 'runbook';
}

export const RUNBOOK_KINDS: ReadonlySet<KnowledgeNodeKind> = new Set(['runbook', 'decision_tree']);
const NEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const isOwnerOnly = (kind: KnowledgeNodeKind) => kind === 'team' || kind === 'service';

/** True when something besides ownership is known about a service. */
export const hasKnowledge = (graph: KnowledgeGraph, node: KnowledgeNode): boolean =>
  node.kind !== 'service' ||
  node.investigations > 0 ||
  [...(graph.neighbours.get(node.id) ?? [])].some(
    (id) => !isOwnerOnly(graph.byId.get(id)?.kind ?? 'service')
  );

export const hasRunbook = (graph: KnowledgeGraph, node: KnowledgeNode): boolean =>
  [...(graph.neighbours.get(node.id) ?? [])].some((id) =>
    RUNBOOK_KINDS.has(graph.byId.get(id)?.kind ?? 'service')
  );

/** Entries a person should look at: little confidence, or an owner nobody confirmed. */
export const needsReview = (node: KnowledgeNode): boolean =>
  confidenceOf(node).level === 'low' ||
  ((node.kind === 'service' || node.kind === 'team') && node.certainty !== 'confirmed');

export const isNew = (node: KnowledgeNode, now: number): boolean =>
  node.updatedAt !== undefined && now - Date.parse(node.updatedAt) <= NEW_WINDOW_MS;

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
      return valuesOf(index, node, key).includes(value);
    case 'owner':
      return node.kind === 'service' && (index.ownersOf.get(node.id) ?? []).includes(value);
    case 'status':
      return statusOf(node) === value;
    case 'tag':
      return (node.tags ?? []).includes(value);
    case 'title':
      return node.label.toLowerCase().includes(value.toLowerCase());
    case 'text':
      return matchesQuery(node, value);
  }
};

/**
 * Faceted search over the graph. A key's own selection is left out when counting that key, so its
 * numbers say what each option would give with every other filter in place.
 */
export const createFacets = (
  graph: KnowledgeGraph,
  index: FacetIndex,
  filters: FilterValues,
  scope: WikiScope
) => {
  const related = scope.related ? relatedScope(graph, scope.related) : undefined;
  const base = graph.nodes.filter(
    (node) =>
      (!related || related.has(node.id)) &&
      (scope.showEmpty || hasKnowledge(graph, node)) &&
      (!scope.gap ||
        (node.kind === 'service' && !hasRunbook(graph, node) && hasKnowledge(graph, node)))
  );

  const passes = (node: KnowledgeNode, skip?: FilterKey) =>
    FILTER_KEYS.every((key) => {
      const values = filters[key] ?? [];
      return (
        key === skip ||
        values.length === 0 ||
        values.some((value) => matchesValue(graph, index, node, key, value))
      );
    });

  const matching = base.filter((node) => passes(node));

  /** Per value: how many entries it would give, and how sure we are about them. */
  const breakdownFor = (dimension: Dimension): Map<string, Breakdown> => {
    const breakdown = new Map<string, Breakdown>();
    for (const node of base) {
      if (!passes(node, dimension)) {
        continue;
      }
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

  /** How many entries there would be with a key's selection removed, e.g. for "All teams". */
  const countWithout = (key: FilterKey): number => base.filter((node) => passes(node, key)).length;

  return { base, matching, breakdownFor, countsFor, countWith, countWithout };
};

export const tabNodes = (nodes: KnowledgeNode[], tab: WikiTabId, now: number): KnowledgeNode[] =>
  tab === 'review'
    ? nodes.filter(needsReview)
    : tab === 'new'
      ? nodes
          .filter((node) => isNew(node, now))
          .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
      : nodes;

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
