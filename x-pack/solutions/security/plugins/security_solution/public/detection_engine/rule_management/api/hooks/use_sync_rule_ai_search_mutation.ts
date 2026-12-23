/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseMutationOptions } from '@kbn/react-query';
import { useMutation } from '@kbn/react-query';
import { enableRuleAiSearch } from '../api';
import { useInvalidateRuleAiSearchStatusQuery } from './use_rule_ai_search_status_query';

/** The enable route starts a full sync when AI search is already on. */
export const useSyncRuleAiSearchMutation = (options?: UseMutationOptions<void, Error, void>) => {
  const invalidateStatus = useInvalidateRuleAiSearchStatusQuery();
  return useMutation<void, Error, void>(() => enableRuleAiSearch(), {
    ...options,
    onSettled: (...args) => {
      invalidateStatus();
      options?.onSettled?.(...args);
    },
  });
};
