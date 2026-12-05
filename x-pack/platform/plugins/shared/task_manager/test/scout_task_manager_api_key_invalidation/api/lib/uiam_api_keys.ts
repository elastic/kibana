/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Agent, fetch } from 'undici';

import {
  generateCosmosDBApiRequestHeaders,
  MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_API_KEYS,
  MOCK_IDP_UIAM_COSMOS_DB_NAME,
  MOCK_IDP_UIAM_COSMOS_DB_URL,
} from '@kbn/mock-idp-utils';

/**
 * Reads from the local UIAM emulator whether it has revoked an API key. A test cannot find out by
 * using the key, because Task Manager never hands out the secret of a key it granted for a task.
 */
export const isUiamApiKeyRevoked = async (id: string): Promise<boolean> => {
  const resource = `dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}/colls/${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_API_KEYS}/docs/${id}`;
  const dispatcher = new Agent({ connect: { rejectUnauthorized: false } });
  try {
    const response = await fetch(`${MOCK_IDP_UIAM_COSMOS_DB_URL}/${resource}`, {
      method: 'GET',
      dispatcher,
      headers: {
        ...generateCosmosDBApiRequestHeaders('GET', 'docs', resource),
        'x-ms-documentdb-partitionkey': JSON.stringify([id]),
      },
    });
    if (response.status !== 200) {
      throw new Error(`Failed to read UIAM API key ${id}: ${await response.text()}`);
    }
    const { revoked } = (await response.json()) as { revoked: boolean };
    return revoked;
  } finally {
    await dispatcher.close();
  }
};
