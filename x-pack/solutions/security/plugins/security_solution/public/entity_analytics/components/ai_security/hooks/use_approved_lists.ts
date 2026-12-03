/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import {
  APPROVED_DOMAINS_LIST_ID,
  APPROVED_TOOLS_LIST_ID,
} from '../../../../../common/entity_analytics/ai_security/approved/rules';
import {
  readApprovedLists,
  setApproved,
  setUpApproval,
  turnOnApprovalAlerts,
} from '../approved/approved_lists_api';
import { AI_AGENTS_QUERY_KEYS } from '../constants';

/**
 * The customer's approved tools and account domains. `data` is undefined while the lists are not set
 * up, and the page then shows no approved status.
 */
export const useApprovedLists = () => {
  const { http } = useKibana().services;
  const spaceId = useSpaceId();
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => [AI_AGENTS_QUERY_KEYS.approvedLists, spaceId], [spaceId]);
  const lists = useQuery({
    queryKey,
    enabled: !!spaceId,
    queryFn: () => readApprovedLists(http),
  });
  const refresh = useCallback(
    () => queryClient.invalidateQueries(queryKey),
    [queryClient, queryKey]
  );
  const setUp = useMutation(() => setUpApproval(http, spaceId ?? 'default'), {
    onSuccess: refresh,
  });
  const turnOn = useMutation(() => turnOnApprovalAlerts(http), { onSuccess: refresh });
  const setTool = useMutation(
    ({ value, approved }: { value: string; approved: boolean }) =>
      setApproved(http, APPROVED_TOOLS_LIST_ID, value, approved),
    { onSuccess: refresh }
  );
  const setDomain = useMutation(
    ({ value, approved }: { value: string; approved: boolean }) =>
      setApproved(http, APPROVED_DOMAINS_LIST_ID, value, approved),
    { onSuccess: refresh }
  );
  return { lists: lists.data, isLoading: lists.isLoading, setUp, turnOn, setTool, setDomain };
};
