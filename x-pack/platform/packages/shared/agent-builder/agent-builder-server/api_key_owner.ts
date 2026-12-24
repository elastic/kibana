/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';

/**
 * Resolves the API key creator's profile uid via Elasticsearch, when available.
 *
 * `getCurrentUser` for API-key auth often omits `profile_uid`. Looking up the key with
 * `with_profile_uid` recovers the creator's profile so ownership can match interactive
 * sessions for the same user. Returns undefined for older keys, creators without an activated
 * profile, and keys Elasticsearch can't look up.
 */
export const getApiKeyOwnerProfileUid = async ({
  apiKeyId,
  esClient,
}: {
  apiKeyId: string;
  /** Scoped to the request made with the key: a key may always look itself up. */
  esClient: ElasticsearchClient;
}): Promise<string | undefined> => {
  try {
    const response = await esClient.security.getApiKey({
      with_profile_uid: true,
      id: apiKeyId,
    });

    return response.api_keys?.[0]?.profile_uid;
  } catch (error) {
    if (
      error instanceof errors.ResponseError &&
      (error.statusCode === 403 || error.statusCode === 404)
    ) {
      return undefined;
    }
    throw error;
  }
};
