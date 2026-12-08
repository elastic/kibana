/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CONFIDENCE_LEVELS } from './confidence';
import { valuesOf, type Breakdown, type Dimension, type FacetIndex } from './facets';
import type { KnowledgeNode } from './knowledge_graph';

/** What the list can be grouped by. */
export type GroupBy = 'none' | Dimension;
export const GROUP_OPTIONS: readonly GroupBy[] = [
  'none',
  'type',
  'team',
  'service',
  'confidence',
  'source',
  'investigation',
];

/** Entries with nothing on the dimension (no team, no source) sit under this value. */
export const OTHER_GROUP = '__other__';

export interface EntryGroup {
  value: string;
  nodes: KnowledgeNode[];
  breakdown: Breakdown;
}

/**
 * Splits entries into groups, one per value of the dimension. An entry with several values (it
 * belongs to two teams, or was read from two sources) appears under each. Groups are biggest first;
 * confidence goes High, Medium, Low; entries with no value come last as "other".
 */
export const groupNodes = (
  nodes: KnowledgeNode[],
  dimension: Dimension,
  index: FacetIndex
): EntryGroup[] => {
  const groups = new Map<string, KnowledgeNode[]>();
  for (const node of nodes) {
    const values = [...new Set(valuesOf(index, node, dimension))];
    for (const value of values.length > 0 ? values : [OTHER_GROUP]) {
      groups.set(value, [...(groups.get(value) ?? []), node]);
    }
  }
  const result: EntryGroup[] = [...groups].map(([value, members]) => {
    const breakdown: Breakdown = { count: members.length, high: 0, medium: 0, low: 0 };
    for (const member of members) {
      breakdown[index.levelOf.get(member.id) ?? 'low'] += 1;
    }
    return { value, nodes: members, breakdown };
  });
  const rank = (value: string) => (value === OTHER_GROUP ? 1 : 0);
  return result.sort((a, b) => {
    if (rank(a.value) !== rank(b.value)) {
      return rank(a.value) - rank(b.value);
    }
    if (dimension === 'confidence') {
      return (
        CONFIDENCE_LEVELS.indexOf(a.value as never) - CONFIDENCE_LEVELS.indexOf(b.value as never)
      );
    }
    return b.nodes.length - a.nodes.length || a.value.localeCompare(b.value);
  });
};

/** Groups start collapsed, except when there is only one: nothing to choose between. */
export const defaultOpen = (groupCount: number): boolean => groupCount === 1;

/** What the overview strip shows its tiles by: the list's grouping, or type when the list is flat. */
export const stripDimension = (group: GroupBy): Dimension => (group === 'none' ? 'type' : group);
