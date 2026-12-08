/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { readPolicyWatchlist } from '../policies/policies_api';
import { AI_AGENTS_QUERY_KEYS } from '../constants';

/** The space's built-in watchlist of users with a finding, once Entity Store is on. Nothing here makes it. */
export const usePolicyWatchlist = ({ enabled }: { enabled: boolean }) => {
  const { http } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.policyWatchlist, spaceId],
    enabled: enabled && !!spaceId,
    queryFn: () => readPolicyWatchlist(http),
  });
};
