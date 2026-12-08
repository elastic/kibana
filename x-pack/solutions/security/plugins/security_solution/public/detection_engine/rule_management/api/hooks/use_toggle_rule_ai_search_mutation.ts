/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseMutationOptions } from '@kbn/react-query';
import { useMutation } from '@kbn/react-query';
import { disableRuleAiSearch, enableRuleAiSearch } from '../api';
import { useInvalidateRuleAiSearchStatusQuery } from './use_rule_ai_search_status_query';

/** Turns AI search for installed rules on (`true`) or off (`false`) in the current space. */
export const useToggleRuleAiSearchMutation = (
  options?: UseMutationOptions<void, Error, boolean>
) => {
  const invalidateStatus = useInvalidateRuleAiSearchStatusQuery();
  return useMutation<void, Error, boolean>(
    (turnOn) => (turnOn ? enableRuleAiSearch() : disableRuleAiSearch()),
    {
      ...options,
      onSettled: (...args) => {
        invalidateStatus();
        options?.onSettled?.(...args);
      },
    }
  );
};
