/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useState } from 'react';
import { useRuleAiSearchStatusQuery } from '../../../rule_management/api/hooks/use_rule_ai_search_status_query';
import { useToggleRuleAiSearchMutation } from '../../../rule_management/api/hooks/use_toggle_rule_ai_search_mutation';

export const useRuleAiSearchSetting = ({
  isShown,
  isSavingOtherSettings,
}: {
  isShown: boolean;
  isSavingOtherSettings: boolean;
}) => {
  const { data: status } = useRuleAiSearchStatusQuery({ enabled: isShown });
  const { mutateAsync, isLoading } = useToggleRuleAiSearchMutation();
  const [draft, setDraft] = useState<boolean>();
  const savedOn = status?.enabled === true;
  const isSaving = isSavingOtherSettings || isLoading;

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
      isDisabled: isSaving,
    },
  };
};
