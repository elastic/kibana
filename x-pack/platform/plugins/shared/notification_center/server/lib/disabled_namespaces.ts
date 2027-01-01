/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { Logger } from '@kbn/core/server';
import type { IUserStorageClient } from '@kbn/core-user-storage-common';
import { DISABLED_NAMESPACES_KEY, disabledNamespacesSchema } from '../storage/user_storage';

/**
 * Namespaces this user turned off. A storage failure leaves every namespace enabled,
 * so a preference read cannot hide notifications the user did not disable.
 */
export const getDisabledNamespaces = async (
  client: IUserStorageClient,
  logger: Logger
): Promise<string[]> => {
  try {
    const stored = await client.get(DISABLED_NAMESPACES_KEY);
    const parsed = disabledNamespacesSchema.safeParse(stored);
    if (!parsed.success) {
      logger.debug(`Ignoring invalid disabled notification namespaces. ${parsed.error.message}`);
      return [];
    }
    return parsed.data;
  } catch (error) {
    logger.debug('Failed to fetch disabled notification namespaces.', { error });
    return [];
  }
};

/** Excludes disabled namespaces. An empty list adds no clause. */
export const buildDisabledNamespaceFilters = (
  disabledNamespaces: readonly string[]
): QueryDslQueryContainer[] => {
  if (disabledNamespaces.length === 0) {
    return [];
  }
  return [
    {
      bool: {
        must_not: {
          terms: { namespace: [...disabledNamespaces] },
        },
      },
    },
  ];
};
