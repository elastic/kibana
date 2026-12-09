/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CONFIDENCE_LEVELS } from './confidence';
import {
  GROUP_DIMENSIONS,
  NO_VALUE,
  valuesOf,
  type Breakdown,
  type Dimension,
  type FacetIndex,
  type GroupDimension,
} from './facets';
import type { KnowledgeNode, KnowledgeNodeKind } from './knowledge_graph';

/** What the list and the overview can be grouped by. */
export type GroupBy = 'none' | GroupDimension;
export const GROUP_OPTIONS: readonly GroupBy[] = ['none', ...GROUP_DIMENSIONS];

/** Teams come first in how people look for knowledge, so the wiki opens grouped by them. */
export const DEFAULT_GROUP: GroupBy = 'team';
const GROUP_STORAGE_KEY = 'nightshift.wiki.groupBy';

/** A grouping from the URL or storage; anything unknown is no choice. */
export const parseGroup = (value: string | null | undefined): GroupBy | undefined => {
  // `group=learned_in` (one group per run) became Learn method (one per way of learning).
  const group = value === 'learned_in' ? 'learn_method' : value;
  return (GROUP_OPTIONS as readonly string[]).includes(group ?? '')
    ? (group as GroupBy)
    : undefined;
};

/** The person's own choice, remembered in the browser; never required. */
export const readSavedGroup = (): GroupBy | undefined => {
  try {
    return parseGroup(window.localStorage.getItem(GROUP_STORAGE_KEY));
  } catch {
    return undefined;
  }
};

export const saveGroup = (group: GroupBy) => {
  chosenThisSession = true;
  try {
    window.localStorage.setItem(GROUP_STORAGE_KEY, group);
  } catch {
    // The choice is just not remembered.
  }
};

/** Whether the person has picked a grouping since the page loaded (not remembered across loads). */
let chosenThisSession = false;
/** For tests: forget a choice made this session. */
export const resetSessionGroupChoice = () => {
  chosenThisSession = false;
};

/**
 * Filtered to some types and nothing else (no team, service, source, confidence, tag, search text
 * or any other filter): the list is "all the runbooks", which reads best split by service.
 */
export const hasOnlyTypeFilter = (filters: Partial<Record<string, string[]>>): boolean =>
  (filters.type ?? []).length > 0 &&
  Object.entries(filters).every(([key, values]) => key === 'type' || (values ?? []).length === 0);

/**
 * The grouping in effect. In order: the URL (`?group=`, which every manual pick writes); then, when
 * Type is the only active filter and nobody has picked a grouping this session, Service instead of
 * the usual default; then the saved choice (an old Investigation one falls back); then Team. The
 * Service rule is only a default: it is not saved, and it goes away with the type filter.
 */
export const resolveGroup = (
  param: string | null | undefined,
  filters: Partial<Record<string, string[]>> = {},
  /** Looking at what one scan found: by type, so teams, services and entries read apart. */
  whatWeFound = false
): GroupBy =>
  parseGroup(param) ??
  (whatWeFound && !chosenThisSession ? 'type' : undefined) ??
  (hasOnlyTypeFilter(filters) && !chosenThisSession ? 'service' : undefined) ??
  readSavedGroup() ??
  DEFAULT_GROUP;

/** Entries with nothing on the dimension (no team, no source) sit under this value. */
export const OTHER_GROUP = NO_VALUE;

export interface EntryGroup {
  value: string;
  nodes: KnowledgeNode[];
  breakdown: Breakdown;
  /** How many entries of each type are in the group, biggest first; zero counts are left out. */
  types: Array<{ kind: KnowledgeNodeKind; count: number }>;
}

/**
 * Splits entries into groups, one per value of the dimension. An entry with several values (it
 * belongs to two teams, or was read from two sources) appears under each. Groups are biggest first;
 * confidence goes High, Medium, Low; entries with no value come last as "other".
 */
export const groupNodes = (
  nodes: KnowledgeNode[],
  dimension: Dimension,
  index: FacetIndex,
  /**
   * The values filtered to on this dimension. When there are any, only they make groups: an entry
   * that also has other values stays in the selected group and does not create new ones.
   */
  selected: readonly string[] = []
): EntryGroup[] => {
  const groups = new Map<string, KnowledgeNode[]>();
  for (const node of nodes) {
    const all = [...new Set(valuesOf(index, node, dimension))];
    const values = selected.length > 0 ? all.filter((value) => selected.includes(value)) : all;
    const placed =
      values.length > 0
        ? values
        : selected.length > 0
          ? // Filtered to "No team": the entries without one are that group.
            selected.includes(OTHER_GROUP) && all.length === 0
            ? [OTHER_GROUP]
            : []
          : [OTHER_GROUP];
    for (const value of placed) {
      groups.set(value, [...(groups.get(value) ?? []), node]);
    }
  }
  const result: EntryGroup[] = [...groups].map(([value, members]) => {
    const breakdown: Breakdown = { count: members.length, high: 0, medium: 0, low: 0 };
    const kinds = new Map<KnowledgeNodeKind, number>();
    for (const member of members) {
      breakdown[index.levelOf.get(member.id) ?? 'low'] += 1;
      kinds.set(member.kind, (kinds.get(member.kind) ?? 0) + 1);
    }
    const types = [...kinds]
      .map(([kind, count]) => ({ kind, count }))
      .filter(({ count }) => count > 0)
      .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));
    return { value, nodes: members, breakdown, types };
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

/**
 * Where a click on a group, a tile or a cluster takes the grouping: from Team down to Service, from
 * Service down to Type. Any other grouping stays.
 */
export const drillTarget = (group: GroupBy): GroupBy | undefined =>
  group === 'team' ? 'service' : group === 'service' ? 'type' : undefined;

/** One drill-down: the filter it set and the grouping it left, so removing the filter restores it. */
export interface Drill {
  field: 'team' | 'service';
  value: string;
  from: GroupBy;
  to: GroupBy;
}

/**
 * The grouping to go back to once drill-downs whose filter was removed are undone, newest first.
 * A drill whose grouping was changed by hand since is forgotten without changing anything.
 */
export const undoDrills = (
  drills: readonly Drill[],
  filters: Partial<Record<string, string[]>>,
  group: GroupBy
): { drills: Drill[]; group: GroupBy } => {
  const kept = [...drills];
  let current = group;
  while (kept.length > 0) {
    const last = kept[kept.length - 1];
    if ((filters[last.field] ?? []).includes(last.value)) {
      break;
    }
    kept.pop();
    if (current === last.to) {
      current = last.from;
    }
  }
  return { drills: kept, group: current };
};
