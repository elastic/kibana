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

/** Reads the status, and reads it again every 3 seconds while the first sync runs. */
export const useRuleAiSearchStatusQuery = ({ enabled }: { enabled: boolean }) => {
  const isFeatureEnabled = useIsExperimentalFeatureEnabled('rulesAiSearchEnabled');
  return useQuery(RULE_AI_SEARCH_STATUS_QUERY_KEY, fetchRuleAiSearchStatus, {
    enabled: isFeatureEnabled && enabled,
    retry: false,
    refetchInterval: (data) =>
      data?.enabled && !data.first_sync_complete && !data.first_sync_failed
        ? SYNC_POLL_INTERVAL_MS
        : false,
  });
};

/** Reads the status once. */
export const useIsRuleAiSearchAvailable = (): boolean => {
  const isFeatureEnabled = useIsExperimentalFeatureEnabled('rulesAiSearchEnabled');
  const { data } = useQuery(RULE_AI_SEARCH_STATUS_QUERY_KEY, fetchRuleAiSearchStatus, {
    enabled: isFeatureEnabled,
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  return data != null && !data.unavailable_reason && data.enabled && data.first_sync_complete;
};

export const useInvalidateRuleAiSearchStatusQuery = () => {
  const queryClient = useQueryClient();
  return useCallback(
    () => queryClient.invalidateQueries(RULE_AI_SEARCH_STATUS_QUERY_KEY, { refetchType: 'active' }),
    [queryClient]
  );
};
