/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useState } from 'react';

import type { api_entity_analytics_watchlists_management_create_gen_CreateWatchlistRequestBodyInput as CreateWatchlistRequestBodyInput } from '@kbn/security-solution-entity-analytics-common';
import type { WatchlistFormState } from './use_watchlist_form_state';
import {
  getDefaultWatchlist,
  getWatchlistFieldLengthValidation,
  getWatchlistRiskModifierValidation,
} from './use_watchlist_form_state_shared';
import { useRuleBasedSourceState } from './use_rule_based_source_state';

export const useCreateWatchlistFormState = (): WatchlistFormState => {
  const defaultWatchlist = useMemo<CreateWatchlistRequestBodyInput>(
    () => getDefaultWatchlist(),
    []
  );
  const [watchlist, setWatchlist] = useState<CreateWatchlistRequestBodyInput>(defaultWatchlist);
  const [hasUserEdits, setHasUserEdits] = useState(false);

  const setWatchlistField = <K extends keyof CreateWatchlistRequestBodyInput>(
    key: K,
    value: CreateWatchlistRequestBodyInput[K]
  ) => {
    setWatchlist((prev) => ({ ...prev, [key]: value }));
    setHasUserEdits(true);
  };

  useEffect(() => {
    if (hasUserEdits) {
      return;
    }

    setWatchlist(defaultWatchlist);
  }, [defaultWatchlist, hasUserEdits]);

  const ruleBasedSource = useRuleBasedSourceState({
    watchlistName: watchlist.name,
    isEditMode: false,
    isManaged: watchlist.managed ?? false,
    initialEntitySources: watchlist.entitySources,
    onFieldChange: setWatchlistField,
  });

  const { isNameTooLong, isDescriptionTooLong } = getWatchlistFieldLengthValidation(watchlist);
  const { isRiskModifierInvalid } = getWatchlistRiskModifierValidation(watchlist);
  const isDisabled =
    !watchlist.name.trim() ||
    isNameTooLong ||
    isDescriptionTooLong ||
    isRiskModifierInvalid ||
    !ruleBasedSource.isValid ||
    ruleBasedSource.isValidatingTimestamp;

  return {
    watchlist,
    watchlistId: undefined,
    isEditMode: false,
    isDisabled,
    isNameTooLong,
    isDescriptionTooLong,
    isRiskModifierInvalid,
    setWatchlistField,
    ruleBasedSource,
  };
};
