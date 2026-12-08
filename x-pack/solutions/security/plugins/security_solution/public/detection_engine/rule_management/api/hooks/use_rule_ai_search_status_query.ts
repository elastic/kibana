/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@kbn/react-query';
import { RULE_AI_SEARCH_STATUS_URL } from '../../../../../common/api/detection_engine/rule_management';
import { useIsExperimentalFeatureEnabled } from '../../../../common/hooks/use_experimental_features';
import { fetchRuleAiSearchStatus } from '../api';

const RULE_AI_SEARCH_STATUS_QUERY_KEY = ['GET', RULE_AI_SEARCH_STATUS_URL];

const SYNC_POLL_INTERVAL_MS = 3_000;

/** The status of AI search for installed rules in the current space. */
export const useRuleAiSearchStatusQuery = () => {
  const isFeatureEnabled = useIsExperimentalFeatureEnabled('installedRulesAiSearchEnabled');
  return useQuery(RULE_AI_SEARCH_STATUS_QUERY_KEY, fetchRuleAiSearchStatus, {
    enabled: isFeatureEnabled,
    retry: false,
    refetchInterval: (data) =>
      data?.enabled && !data.firstSyncComplete ? SYNC_POLL_INTERVAL_MS : false,
  });
};

/** The Rules table offers AI search only when it can run: gate open, on, first sync complete. */
export const useIsRuleAiSearchAvailable = (): boolean => {
  const { data } = useRuleAiSearchStatusQuery();
  return data?.gate.open === true && data.enabled && data.firstSyncComplete;
};

export const useInvalidateRuleAiSearchStatusQuery = () => {
  const queryClient = useQueryClient();
  return useCallback(
    () => queryClient.invalidateQueries(RULE_AI_SEARCH_STATUS_QUERY_KEY, { refetchType: 'active' }),
    [queryClient]
  );
};
