/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useState } from 'react';
import { useAppToasts } from '../../../../common/hooks/use_app_toasts';
import {
  useRuleAiSearchStatusQuery,
  useToggleRuleAiSearchMutation,
} from '../../../rule_management/api/hooks/use_rule_ai_search_status_query';
import * as i18n from './translations';

export const useRuleAiSearchSetting = ({
  isShown,
  isSavingOtherSettings,
}: {
  isShown: boolean;
  isSavingOtherSettings: boolean;
}) => {
  const { addSuccess, addError } = useAppToasts();
  const { data: status, isError } = useRuleAiSearchStatusQuery(isShown);
  const { mutate, mutateAsync, isLoading } = useToggleRuleAiSearchMutation();
  const [draft, setDraft] = useState<boolean>();
  const change = isShown && !isError && status && draft !== status.enabled ? draft : undefined;
  const isSaving = isSavingOtherSettings || isLoading;

  // Enabling AI search again requests a full sync.
  const onSyncNow = () =>
    mutate(true, {
      onSuccess: () => addSuccess(i18n.SYNC_STARTED),
      onError: (error) => addError(error, { title: i18n.SYNC_START_FAILED }),
    });

  return {
    isSaving,
    canSave: change !== undefined,
    save: () => (change !== undefined ? mutateAsync(change) : undefined),
    settingsProps: {
      isShown,
      status,
      hasStatusError: isError,
      checked: draft ?? status?.enabled ?? false,
      onChange: setDraft,
      onSyncNow,
      isSyncing: isLoading,
      isDisabled: isSaving,
    },
  };
};
