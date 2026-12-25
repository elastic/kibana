/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@kbn/react-query';
import type { GetRuleAiSearchStatusResponse } from '../../../../../common/api/detection_engine/rule_management';
import { RULE_AI_SEARCH_STATUS_URL } from '../../../../../common/api/detection_engine/rule_management';
import { useIsExperimentalFeatureEnabled } from '../../../../common/hooks/use_experimental_features';
import { fetchRuleAiSearchStatus } from '../api';

const RULE_AI_SEARCH_STATUS_QUERY_KEY = ['GET', RULE_AI_SEARCH_STATUS_URL];

const SYNC_POLL_INTERVAL_MS = 3_000;

const isSyncActive = (status: GetRuleAiSearchStatusResponse): boolean => {
  const {
    sync_in_progress: inProgress,
    full_sync: fullSync,
    state,
    next_run_at: nextRunAt,
  } = status;
  const isRunDue = nextRunAt !== undefined && Date.parse(nextRunAt) <= Date.now();
  return inProgress || fullSync !== undefined || state === 'first_sync' || isRunDue;
};

export const useRuleAiSearchStatusQuery = ({ enabled }: { enabled: boolean }) => {
  const isFeatureEnabled = useIsExperimentalFeatureEnabled('rulesAiSearchEnabled');
  return useQuery(RULE_AI_SEARCH_STATUS_QUERY_KEY, fetchRuleAiSearchStatus, {
    enabled: isFeatureEnabled && enabled,
    retry: false,
    refetchInterval: (data) =>
      data?.enabled && isSyncActive(data) ? SYNC_POLL_INTERVAL_MS : false,
  });
};

export const useIsRuleAiSearchAvailable = (
  syncField: 'first_sync_complete' | 'catalog_sync_complete' = 'first_sync_complete'
): boolean => {
  const isFeatureEnabled = useIsExperimentalFeatureEnabled('rulesAiSearchEnabled');
  const { data } = useQuery(RULE_AI_SEARCH_STATUS_QUERY_KEY, fetchRuleAiSearchStatus, {
    enabled: isFeatureEnabled,
    retry: false,
    refetchInterval: (status) =>
      status?.enabled && !status[syncField] && !status.first_sync_failed
        ? SYNC_POLL_INTERVAL_MS
        : false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  return data != null && !data.unavailable_reason && data.enabled && data[syncField] === true;
};

export const useInvalidateRuleAiSearchStatusQuery = () => {
  const queryClient = useQueryClient();
  return useCallback(
    () => queryClient.invalidateQueries(RULE_AI_SEARCH_STATUS_QUERY_KEY, { refetchType: 'active' }),
    [queryClient]
  );
};
