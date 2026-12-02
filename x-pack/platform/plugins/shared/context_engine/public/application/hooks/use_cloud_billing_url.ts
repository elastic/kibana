/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useKibana } from './use_kibana';

/** The Elastic Cloud billing page, or `undefined` when the cloud plugin does not provide it. */
export const useCloudBillingUrl = (): string | undefined => {
  const {
    services: { cloud },
  } = useKibana();

  const { data } = useQuery<string | null, Error>({
    queryKey: ['context_engine', 'cloud_billing_url'],
    // `null`, not `undefined`, for an absent url: a query function may not resolve to `undefined`.
    queryFn: async () => (await cloud?.getPrivilegedUrls())?.billingUrl ?? null,
    enabled: cloud?.isCloudEnabled === true,
    staleTime: Infinity,
    retry: false,
  });

  return cloud?.isCloudEnabled === true ? (data ?? undefined) : undefined;
};
