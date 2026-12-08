/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { KnowledgeEdge, KnowledgeGraph } from './knowledge_graph';

/** The most levels "Show one more level" goes to: three usually fills the map. */
export const MAX_RELATIONSHIP_LEVEL = 2;

/** 1 or 2 from the URL; anything else is the first level. */
export const parseRelationshipLevel = (value: string | null | undefined): 1 | 2 =>
  value === '2' ? 2 : 1;

/**
 * The entry and what it is directly connected to (its teams, its services and the entries related
 * to it, the same links the flyout's Related section reads), and at level 2 what those connect to.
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
      for (const neighbour of [...(graph.neighbours.get(current) ?? []), ...alsoWith(current)]) {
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

/** How many entries an entry is directly connected to; none dims the "Show relationships" link. */
export const relationshipCount = (graph: KnowledgeGraph, id: string): number =>
  graph.neighbours.get(id)?.size ?? 0;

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
