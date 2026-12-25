/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useState } from 'react';
import { useAppToasts } from '../../../../common/hooks/use_app_toasts';
import { useRuleAiSearchStatusQuery } from '../../../rule_management/api/hooks/use_rule_ai_search_status_query';
import { useSyncRuleAiSearchMutation } from '../../../rule_management/api/hooks/use_sync_rule_ai_search_mutation';
import { useToggleRuleAiSearchMutation } from '../../../rule_management/api/hooks/use_toggle_rule_ai_search_mutation';
import * as i18n from './translations';

export const useRuleAiSearchSetting = ({
  isShown,
  isSavingOtherSettings,
}: {
  isShown: boolean;
  isSavingOtherSettings: boolean;
}) => {
  const { addSuccess, addError } = useAppToasts();
  const { data: status } = useRuleAiSearchStatusQuery({ enabled: isShown });
  const { mutateAsync, isLoading } = useToggleRuleAiSearchMutation();
  const { mutate: syncNow, isLoading: isSyncing } = useSyncRuleAiSearchMutation({
    onSuccess: () => addSuccess(i18n.SYNC_STARTED),
    onError: (error) => addError(error, { title: i18n.SYNC_START_FAILED }),
  });
  const [draft, setDraft] = useState<boolean>();
  const savedOn = status?.enabled === true;
  const isSaving = isSavingOtherSettings || isLoading || isSyncing;

  const save = useCallback(async () => {
    if (draft !== undefined && draft !== savedOn) {
      await mutateAsync(draft);
    }
  }, [draft, savedOn, mutateAsync]);

  return {
    isShown,
    isSaving,
    save,
    settingsProps: {
      isShown,
      status,
      checked: draft ?? savedOn,
      onChange: setDraft,
      onSyncNow: () => syncNow(),
      isSyncing,
      isDisabled: isSaving,
    },
  };
};
