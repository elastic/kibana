/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, IScopedClusterClient } from '@kbn/core-elasticsearch-server';

/**
 * Returns a scoped cluster client whose requests time out after `requestTimeoutMs` instead of
 * the deployment's `elasticsearch.requestTimeout`. The child clients keep the parent's
 * connection pool, headers and transport. Returns the client unchanged when no timeout is set.
 */
export const withRequestTimeout = (
  client: IScopedClusterClient,
  requestTimeoutMs: number | undefined
): IScopedClusterClient => {
  if (requestTimeoutMs === undefined) {
    return client;
  }
  const opts = { requestTimeout: requestTimeoutMs };
  let asCurrentUser: ElasticsearchClient | undefined;
  let asSecondaryAuthUser: ElasticsearchClient | undefined;
  return {
    asInternalUser: client.asInternalUser.child(opts),
    get asCurrentUser() {
      asCurrentUser ??= client.asCurrentUser.child(opts);
      return asCurrentUser;
    },
    get asSecondaryAuthUser() {
      asSecondaryAuthUser ??= client.asSecondaryAuthUser.child(opts);
      return asSecondaryAuthUser;
    },
  };
};
