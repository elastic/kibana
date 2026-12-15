/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import type { CriteriaWithPagination } from '@elastic/eui';
import useSessionStorage from 'react-use/lib/useSessionStorage';
import { isMatch } from 'lodash';

import type { Agent } from '../../../../types';
import type { SelectedInsight } from '../utils/insight_selection';

const FLEET_NAMESPACE = 'fleet';
const AGENT_LIST_SESSION_STORAGE_KEY = 'agentListState';

export type AgentListViewMode = 'list' | 'byVersion';

interface AgentListTableState {
  /** Stored sessions from before this field existed have none: read it with a fallback. */
  viewMode?: AgentListViewMode;
  /** Whether the fleet insights panel is collapsed. Stored sessions from before have none. */
  insightsCollapsed?: boolean;
  /** Whether the "By version" view only lists the versions behind the latest one. */
  behindLatestOnly?: boolean;
  /** The insight tile whose action is applied to the list. Stored sessions from before have none. */
  selectedInsight?: SelectedInsight;
  search: string;
  selectedAgentPolicies: string[];
  selectedStatus: string[];
  selectedTags: string[];
  showUpgradeable: boolean;
  sort: {
    field: keyof Agent;
    direction: 'asc' | 'desc';
  };
  page: {
    index: number;
    size: number;
  };
}

type SessionAgentListState = Omit<
  AgentListTableState,
  'viewMode' | 'insightsCollapsed' | 'behindLatestOnly'
> & {
  viewMode: AgentListViewMode;
  insightsCollapsed: boolean;
  behindLatestOnly: boolean;
  selectedInsight: SelectedInsight | undefined;
  clearFilters: () => void;
  updateTableState: (partialState: Partial<AgentListTableState>) => void;
  onTableChange: (changes: Partial<CriteriaWithPagination<Agent>>) => void;
};

export const defaultAgentListState: AgentListTableState = {
  viewMode: 'list',
  insightsCollapsed: false,
  behindLatestOnly: false,
  search: '',
  selectedAgentPolicies: [],
  selectedStatus: ['healthy', 'unhealthy', 'orphaned', 'updating', 'offline'],
  selectedTags: [],
  showUpgradeable: false,
  sort: {
    field: 'enrolled_at',
    direction: 'desc',
  },
  page: {
    index: 0,
    size: 20,
  },
};

export const useSessionAgentListState = (): SessionAgentListState => {
  const fullStorageKey = `${FLEET_NAMESPACE}.${AGENT_LIST_SESSION_STORAGE_KEY}`;

  const [sessionState, setSessionState] = useSessionStorage<AgentListTableState>(
    fullStorageKey,
    defaultAgentListState
  );

  // Utility functions
  const updateTableState = useCallback(
    (partialState: Partial<AgentListTableState>) => {
      const newState = { ...sessionState, ...partialState };
      setSessionState(newState);
    },
    [sessionState, setSessionState]
  );

  // Atomic update function for table changes - prevents multiple rapid updates
  const onTableChange = useCallback(
    (changes: Partial<CriteriaWithPagination<Agent>>) => {
      const latestState = sessionState;
      const updates: Partial<AgentListTableState> = {};

      // Check if pagination has actually changed using isMatch for partial deep compare
      if (changes.page && !isMatch(latestState.page, changes.page)) {
        updates.page = {
          index: changes.page.index,
          size: changes.page.size,
        };
      }

      // Check if sort has actually changed using isMatch for partial deep compare
      if (changes.sort && !isMatch(latestState.sort, changes.sort)) {
        updates.sort = {
          field: changes.sort.field,
          direction: changes.sort.direction,
        };
      }

      // Only update if there are actual changes
      if (Object.keys(updates).length > 0) {
        const newState = { ...latestState, ...updates };
        setSessionState(newState);
      }
    },
    [sessionState, setSessionState]
  );

  // Reset filters to default state
  // Do not reset sort parameters, but reset page back to index 0
  const clearFilters = useCallback(() => {
    const latestState = sessionState;
    const { search, selectedAgentPolicies, selectedStatus, selectedTags, showUpgradeable } =
      defaultAgentListState;
    updateTableState({
      search,
      selectedAgentPolicies,
      selectedStatus,
      selectedTags,
      showUpgradeable,
      // The tile was one of the filters that were cleared
      selectedInsight: undefined,
      page: {
        ...latestState.page,
        index: 0, // Reset to first page
      },
    });
  }, [sessionState, updateTableState]);

  return {
    // Current state
    viewMode: sessionState.viewMode ?? 'list',
    insightsCollapsed: sessionState.insightsCollapsed ?? false,
    behindLatestOnly: sessionState.behindLatestOnly ?? false,
    selectedInsight: sessionState.selectedInsight,
    search: sessionState.search,
    selectedAgentPolicies: sessionState.selectedAgentPolicies,
    selectedStatus: sessionState.selectedStatus,
    selectedTags: sessionState.selectedTags,
    showUpgradeable: sessionState.showUpgradeable,
    sort: sessionState.sort,
    page: sessionState.page,

    // Utility functions
    clearFilters,
    updateTableState,
    onTableChange,
  };
};
