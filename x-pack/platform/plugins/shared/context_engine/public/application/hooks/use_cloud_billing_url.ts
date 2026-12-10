/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery, useQueryClient } from '@kbn/react-query';
import { useKibana } from './use_kibana';

const QUERY_KEY = ['context_engine', 'cloud_billing_url'];
const ABSENT_URL_STALE_TIME_MS = 60 * 1000;

/** The Elastic Cloud billing page, or `undefined` when the cloud plugin does not provide it. */
export const useCloudBillingUrl = (): string | undefined => {
  const {
    services: { cloud },
  } = useKibana();

  const queryClient = useQueryClient();
  const hasUrl = queryClient.getQueryData<string | null>(QUERY_KEY) != null;

  const { data } = useQuery<string | null, Error>({
    queryKey: QUERY_KEY,
    // `null`, not `undefined`, for an absent url: a query function may not resolve to `undefined`.
    queryFn: async () => (await cloud?.getPrivilegedUrls())?.billingUrl ?? null,
    enabled: cloud?.isCloudEnabled === true,
    // A found url never changes; an absent one is looked up again, since the cloud plugin may not
    // have had it yet.
    staleTime: hasUrl ? Infinity : ABSENT_URL_STALE_TIME_MS,
    retry: false,
  });

  return cloud?.isCloudEnabled === true ? (data ?? undefined) : undefined;
};
