/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { combineKuery } from './group_agent_versions';
import type { InsightAction, InsightTileId } from './insight_signals';

/** The tile whose action was applied last. Only one tile is selected at a time. */
export interface SelectedInsight {
  id: InsightTileId;
  action: InsightAction;
}

/** What the tiles change in the list: the view, the search and the status filter. */
export interface InsightListState {
  viewMode: 'list' | 'byVersion';
  behindLatestOnly: boolean;
  search: string;
  selectedStatus: string[];
}

const sameStatuses = (a: string[], b: string[]) =>
  a.length === b.length && a.every((status) => b.includes(status));

/**
 * Takes a query out of a search it was added to with `combineKuery`, which wraps the rest of the
 * search in parentheses.
 */
export const removeKuery = (search: string, kuery: string): string => {
  const trimmed = search.trim();
  if (!kuery || trimmed === kuery) {
    return kuery ? '' : search;
  }
  const suffix = ` and ${kuery}`;
  if (!trimmed.endsWith(suffix)) {
    return search;
  }
  const rest = trimmed.slice(0, -suffix.length);
  return rest.startsWith('(') && rest.endsWith(')') ? rest.slice(1, -1) : rest;
};

/** Whether the list still shows what the selected tile asked for: the filters may have changed since. */
export const isInsightApplied = (
  selected: SelectedInsight | undefined,
  state: InsightListState
): boolean => {
  if (!selected) return false;
  const { action } = selected;
  switch (action.type) {
    case 'byVersion':
      return state.viewMode === 'byVersion' && state.behindLatestOnly === action.behindLatestOnly;
    case 'status':
      return state.viewMode === 'list' && sameStatuses(state.selectedStatus, action.statuses);
    case 'kuery':
      // A tile without a query lists all the agents: it is applied while nothing else is searched
      return (
        state.viewMode === 'list' &&
        (action.kuery ? state.search.includes(action.kuery) : state.search.trim() === '')
      );
  }
};

export interface InsightClickResult {
  /** What to change in the list. */
  view: 'list' | 'byVersion';
  behindLatestOnly?: boolean;
  search: string;
  selectedStatus: string[];
  /** The tile that is selected after the click, none when it was clicked a second time. */
  selected?: SelectedInsight;
}

/**
 * What a click on a tile does: the effect of the tile selected before is undone, then the effect of
 * the clicked tile is applied, so the tiles never add up. Clicking the selected tile again
 * clears it.
 */
export const resolveInsightClick = (
  clicked: SelectedInsight,
  selected: SelectedInsight | undefined,
  state: InsightListState
): InsightClickResult => {
  const wasApplied = isInsightApplied(selected, state);
  let { search, selectedStatus } = state;

  if (selected && wasApplied) {
    if (selected.action.type === 'kuery') {
      search = removeKuery(search, selected.action.kuery);
    } else if (selected.action.type === 'status') {
      selectedStatus = [];
    }
  }

  if (selected && wasApplied && selected.id === clicked.id) {
    return { view: 'list', search, selectedStatus };
  }

  const { action } = clicked;
  switch (action.type) {
    case 'byVersion':
      return {
        view: 'byVersion',
        behindLatestOnly: action.behindLatestOnly,
        search,
        selectedStatus,
        selected: clicked,
      };
    case 'status':
      return { view: 'list', search, selectedStatus: action.statuses, selected: clicked };
    case 'kuery':
      return {
        view: 'list',
        // Already there, for instance after a reload that forgot the selected tile: not added twice
        search:
          !action.kuery || search.includes(action.kuery)
            ? search
            : combineKuery(search, action.kuery),
        selectedStatus,
        selected: clicked,
      };
  }
};
