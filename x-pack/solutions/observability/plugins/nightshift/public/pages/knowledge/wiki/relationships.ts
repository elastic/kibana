/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { KnowledgeEdge, KnowledgeGraph } from './knowledge_graph';
import { relatedNodeIds } from './related_sections';

/** The most levels "Show one more level" goes to: three usually fills the map. */
export const MAX_RELATIONSHIP_LEVEL = 2;

/** 1 or 2 from the URL; anything else is the first level. */
export const parseRelationshipLevel = (value: string | null | undefined): 1 | 2 =>
  value === '2' ? 2 : 1;

/**
 * The entry and what the flyout's Related section lists for it (owned by, applies to, knowledge
 * about it, use with, possibly related), plus anything `alsoWith` adds (the teams that own it);
 * at level 2, the same for each of those. Investigations are not entries, so they are not here.
 */
export const relationshipSet = (
  graph: KnowledgeGraph,
  id: string,
  level: 1 | 2 = 1,
  /** More nodes an entry belongs with, e.g. the teams that own the services it is about. */
  alsoWith: (id: string) => Iterable<string> = () => []
): Set<string> => {
  const set = new Set<string>(graph.byId.has(id) ? [id] : []);
  let frontier = [...set];
  for (let step = 0; step < level; step++) {
    const next: string[] = [];
    for (const current of frontier) {
      const node = graph.byId.get(current);
      const related = node ? relatedNodeIds(graph, node) : new Set<string>();
      for (const neighbour of [...related, ...alsoWith(current)]) {
        if (graph.byId.has(neighbour) && !set.has(neighbour)) {
          set.add(neighbour);
          next.push(neighbour);
        }
      }
    }
    frontier = next;
  }
  return set;
};

/**
 * What "Show relationships" would show besides the entry: its related entries and the
 * investigations it was found in. None dims the link.
 */
export const relationshipCount = (graph: KnowledgeGraph, id: string): number => {
  const node = graph.byId.get(id);
  return node ? relatedNodeIds(graph, node).size + (node.foundIn?.length ?? 0) : 0;
};

/** How far each node is from the entry: 0 for the entry, 1 for its related entries, then 2. */
export const relationshipLevels = (
  graph: KnowledgeGraph,
  id: string,
  level: 1 | 2 = 1,
  alsoWith: (id: string) => Iterable<string> = () => []
): Map<string, number> => {
  const levels = new Map<string, number>();
  const one = relationshipSet(graph, id, 1, alsoWith);
  const all = level === 2 ? relationshipSet(graph, id, 2, alsoWith) : one;
  for (const node of all) {
    levels.set(node, node === id ? 0 : one.has(node) ? 1 : 2);
  }
  return levels;
};

/** What a link says: who owns what, and whether a name is in an entry's title or only its text. */
export const relationshipLabel = (edge: KnowledgeEdge): string => {
  if (edge.kind === 'owns') {
    return i18n.translate('xpack.nightshift.knowledge.relationships.owns', {
      defaultMessage: 'owns',
    });
  }
  return edge.direct
    ? i18n.translate('xpack.nightshift.knowledge.relationships.inTitle', {
        defaultMessage: 'named in the title',
      })
    : i18n.translate('xpack.nightshift.knowledge.relationships.inText', {
        defaultMessage: 'mentioned in the text',
      });
};
