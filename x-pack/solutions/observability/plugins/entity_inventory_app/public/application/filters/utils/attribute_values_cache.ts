/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryClient } from '@kbn/react-query';

export const ATTRIBUTE_VALUES_STALE_TIME_MS = 60_000;

export const ATTRIBUTE_VALUES_QUERY_KEY = ['entityInventory', 'attributeValues'] as const;

export const refetchExpiredAttributeValues = (queryClient: QueryClient) =>
  queryClient.refetchQueries(
    {
      queryKey: ATTRIBUTE_VALUES_QUERY_KEY,
      type: 'active',
      predicate: ({ state }) => Date.now() - state.dataUpdatedAt >= ATTRIBUTE_VALUES_STALE_TIME_MS,
    },
    { cancelRefetch: false }
  );
