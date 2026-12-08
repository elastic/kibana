/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseMutationOptions } from '@kbn/react-query';
import { useMutation } from '@kbn/react-query';
import type {
  RunRuleAiSearchRequestBodyInput,
  RunRuleAiSearchResponse,
} from '../../../../../common/api/detection_engine/rule_management';
import { runRuleAiSearch } from '../api';
import { useInvalidateRuleAiSearchStatusQuery } from './use_rule_ai_search_status_query';

/** Starts a sync of AI search for installed rules in the current space now. */
export const useRunRuleAiSearchMutation = (
  options?: UseMutationOptions<RunRuleAiSearchResponse, Error, RunRuleAiSearchRequestBodyInput>
) => {
  const invalidateStatus = useInvalidateRuleAiSearchStatusQuery();
  return useMutation<RunRuleAiSearchResponse, Error, RunRuleAiSearchRequestBodyInput>(
    runRuleAiSearch,
    {
      ...options,
      onSettled: (...args) => {
        invalidateStatus();
        options?.onSettled?.(...args);
      },
    }
  );
};
