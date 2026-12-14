/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IScopedClusterClient } from '@kbn/core/server';

/**
 * Elasticsearch rejects a whole search with 403 when it names a concrete index the user cannot
 * read, while unreadable indices matched by a wildcard are skipped silently. This drops the
 * concrete names the current user cannot read so the rest of the search can still run.
 * Skipped under CPS: `hasPrivileges` only sees the origin project, so it would drop indices that
 * are readable on a linked project.
 */
export const filterReadableIndexPatterns = async (
  client: IScopedClusterClient,
  indexPatterns: string[],
  cpsRead: boolean
): Promise<string[]> => {
  if (cpsRead) {
    return indexPatterns;
  }

  const concreteNames = indexPatterns.filter(
    (pattern) => !pattern.includes('*') && !pattern.includes(':') && !pattern.startsWith('-')
  );
  if (concreteNames.length === 0) {
    return indexPatterns;
  }

  const { index } = await client.asCurrentUser.security.hasPrivileges({
    index: [{ names: concreteNames, privileges: ['read'] }],
  });

  return indexPatterns.filter(
    (pattern) => !concreteNames.includes(pattern) || index[pattern]?.read !== false
  );
};
