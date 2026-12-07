/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  api_entity_analytics_watchlists_management_create_gen_CreateWatchlistRequestBodyInput as CreateWatchlistRequestBodyInput,
  api_entity_analytics_watchlists_data_source_common_gen_MonitoringEntitySource as MonitoringEntitySource,
} from '@kbn/security-solution-entity-analytics-common';
import { useCreateWatchlistFormState } from './use_watchlist_form_state_create';
import { useEditWatchlistFormState } from './use_watchlist_form_state_edit';
import type { useRuleBasedSourceState } from './use_rule_based_source_state';

export type WatchlistsFlyoutMode = 'create' | 'edit';

export interface UseWatchlistFormStateParams {
  mode: WatchlistsFlyoutMode;
  watchlistId?: string;
}

export interface WatchlistFormState {
  watchlist: CreateWatchlistRequestBodyInput;
  watchlistId?: string;
  /** Set when an index source exists but has no stored API key — sync is paused until refreshed. */
  indexSourceWithMissingApiKey?: MonitoringEntitySource;
  /** Whether the data sources differ from the ones loaded into the form (edit mode only). */
  hasEntitySourceChanges?: boolean;
  isEditMode: boolean;
  isDisabled: boolean;
  isNameTooLong: boolean;
  isDescriptionTooLong: boolean;
  isRiskModifierInvalid: boolean;
  setWatchlistField: <K extends keyof CreateWatchlistRequestBodyInput>(
    key: K,
    value: CreateWatchlistRequestBodyInput[K]
  ) => void;
  ruleBasedSource: ReturnType<typeof useRuleBasedSourceState>;
}

export const useWatchlistFormState = ({
  mode,
  watchlistId,
}: UseWatchlistFormStateParams): WatchlistFormState => {
  const editState = useEditWatchlistFormState({ watchlistId });
  const createState = useCreateWatchlistFormState();

  return mode === 'edit' ? editState : createState;
};
