/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useState } from 'react';

import type { api_entity_analytics_watchlists_management_create_gen_CreateWatchlistRequestBodyInput as CreateWatchlistRequestBodyInput } from '@kbn/security-solution-entity-analytics-common';
import { useGetWatchlistFormData } from './use_get_watchlist_form_data';
import type { WatchlistFormState } from './use_watchlist_form_state';
import {
  getDefaultWatchlist,
  getWatchlistFieldLengthValidation,
  getWatchlistRiskModifierValidation,
} from './use_watchlist_form_state_shared';
import { useRuleBasedSourceState } from './use_rule_based_source_state';

export interface UseEditWatchlistFormStateParams {
  watchlistId?: string;
}

export const useEditWatchlistFormState = ({
  watchlistId,
}: UseEditWatchlistFormStateParams): WatchlistFormState => {
  const defaultWatchlist = useMemo<CreateWatchlistRequestBodyInput>(
    () => getDefaultWatchlist(),
    []
  );
  const [initialWatchlist, setInitialWatchlist] =
    useState<CreateWatchlistRequestBodyInput>(defaultWatchlist);
  const [watchlist, setWatchlist] = useState<CreateWatchlistRequestBodyInput>(defaultWatchlist);
  const [hasUserEdits, setHasUserEdits] = useState(false);

  const setWatchlistField = <K extends keyof CreateWatchlistRequestBodyInput>(
    key: K,
    value: CreateWatchlistRequestBodyInput[K]
  ) => {
    setWatchlist((prev) => ({ ...prev, [key]: value }));
    setHasUserEdits(true);
  };

  const { initialWatchlist: fetchedWatchlist, indexSourceWithMissingApiKey } =
    useGetWatchlistFormData(watchlistId);

  useEffect(() => {
    if (!fetchedWatchlist || hasUserEdits) {
      return;
    }

    setInitialWatchlist(fetchedWatchlist);
    setWatchlist(fetchedWatchlist);
  }, [fetchedWatchlist, hasUserEdits]);

  useEffect(() => {
    if (watchlistId) {
      setHasUserEdits(false);
    }
  }, [watchlistId]);

  const ruleBasedSource = useRuleBasedSourceState({
    watchlistName: watchlist.name,
    isEditMode: true,
    isManaged: watchlist.managed ?? false,
    initialEntitySources: watchlist.entitySources,
    onFieldChange: setWatchlistField,
  });

  const isMissingId = !watchlistId;
  const hasEntitySourceChanges =
    JSON.stringify(watchlist.entitySources) !== JSON.stringify(initialWatchlist.entitySources);
  const hasChanges =
    watchlist.name.trim() !== initialWatchlist.name.trim() ||
    watchlist.description?.trim() !== initialWatchlist.description?.trim() ||
    watchlist.riskModifier !== initialWatchlist.riskModifier ||
    hasEntitySourceChanges;
  const { isNameTooLong, isDescriptionTooLong } = getWatchlistFieldLengthValidation(watchlist);
  const { isRiskModifierInvalid } = getWatchlistRiskModifierValidation(watchlist);
  const isDisabled =
    isMissingId ||
    !watchlist.name.trim() ||
    !hasChanges ||
    isNameTooLong ||
    isDescriptionTooLong ||
    isRiskModifierInvalid ||
    !ruleBasedSource.isValid ||
    ruleBasedSource.isValidatingTimestamp;

  return {
    watchlist,
    watchlistId,
    indexSourceWithMissingApiKey,
    hasEntitySourceChanges,
    isEditMode: true,
    isDisabled,
    isNameTooLong,
    isDescriptionTooLong,
    isRiskModifierInvalid,
    setWatchlistField,
    ruleBasedSource,
  };
};
