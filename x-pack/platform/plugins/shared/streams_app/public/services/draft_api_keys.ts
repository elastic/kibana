/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsRepositoryClient } from '@kbn/streams-plugin/public/api';

export const releaseDraftApiKeys = async (
  {
    streamsRepositoryClient,
    unitId,
  }: {
    streamsRepositoryClient: StreamsRepositoryClient;
    unitId: string;
  },
  apiKeyIds: string[],
  keepalive = false
): Promise<void> => {
  if (apiKeyIds.length === 0) {
    return;
  }

  try {
    await streamsRepositoryClient.fetch('POST /internal/streams/unit/{id}/draft_api_keys/release', {
      params: { path: { id: unitId }, body: { apiKeyIds } },
      signal: null,
      keepalive,
    });
  } catch {
    // The lease cleanup also covers unavailable connections and interrupted requests.
  }
};
