/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient, ScoutTestConfig } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { createSystemIndicesEsClient, SYSTEM_INDICES_HEADERS } from './system_indices_es_client';

const SECURITY_TOKENS_INDEX = '.security-tokens';

/**
 * Deletes the access and refresh token documents that were created since `createdSince` (epoch milliseconds)
 * to simulate Elasticsearch removing expired token documents after some period of time.
 *
 * `.security-tokens` is a restricted index that Scout's `esClient` cannot reach, so this signs in to
 * Elasticsearch as the system indices superuser, which only works on a local cluster.
 *
 * The documents cannot be matched by user, so the time window is the narrowest filter there is. Tokens that
 * other specs created earlier survive, but a spec that runs at the same time and signs in after `createdSince`
 * loses its session. Only call this from a config that runs its specs one at a time.
 */
export async function deleteTokenDocumentsCreatedSince(
  esClient: EsClient,
  config: ScoutTestConfig,
  createdSince: number
) {
  const systemIndicesEsClient = await createSystemIndicesEsClient(esClient, config);

  try {
    // Make sure that the tokens that were just created are available for search.
    await systemIndicesEsClient.indices.refresh(
      { index: SECURITY_TOKENS_INDEX },
      { headers: SYSTEM_INDICES_HEADERS }
    );

    const response = await systemIndicesEsClient.deleteByQuery(
      {
        index: SECURITY_TOKENS_INDEX,
        query: {
          bool: {
            filter: [
              { match: { doc_type: 'token' } },
              { range: { creation_time: { gte: createdSince } } },
            ],
          },
        },
        refresh: true,
      },
      { headers: SYSTEM_INDICES_HEADERS }
    );

    expect(response.deleted).toBeGreaterThan(0);
  } finally {
    await systemIndicesEsClient.close();
  }
}
