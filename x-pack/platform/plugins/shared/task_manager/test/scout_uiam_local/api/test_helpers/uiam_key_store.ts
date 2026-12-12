/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHmac } from 'node:crypto';
import { Agent, fetch } from 'undici';

import { schema } from '@kbn/config-schema';
import {
  MOCK_IDP_UIAM_COSMOS_DB_ACCESS_KEY,
  MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_API_KEYS,
  MOCK_IDP_UIAM_COSMOS_DB_NAME,
  MOCK_IDP_UIAM_COSMOS_DB_URL,
} from '@kbn/mock-idp-utils';
import { expect } from '@kbn/scout/api';

// UIAM keeps its keys in the Cosmos DB emulator of the local stack, which answers over a
// self-signed certificate. Its address, name and master key are the ones the Mock IdP seeder uses.
const API_KEYS_LINK = `dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}/colls/${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_API_KEYS}`;

/** Who created a UIAM API key, as UIAM's key store records it. */
export interface UiamKeyCreator {
  creator: string;
  creator_type: string;
}

/** Signs a query on the API keys collection with the emulator's master key. */
const signQuery = (date: string): string => {
  const signature = createHmac('sha256', Buffer.from(MOCK_IDP_UIAM_COSMOS_DB_ACCESS_KEY, 'base64'))
    .update(`post\ndocs\n${API_KEYS_LINK}\n${date.toLowerCase()}\n\n`)
    .digest('base64');
  return encodeURIComponent(`type=master&ver=1.0&sig=${signature}`);
};

/** Asks UIAM's key store who created an API key. */
export const getUiamKeyCreator = async (keyId: string): Promise<UiamKeyCreator> => {
  const queryResponseSchema = schema.object(
    {
      Documents: schema.arrayOf(
        schema.object({ creator: schema.string(), creator_type: schema.string() }),
        { minSize: 1, maxSize: 1 }
      ),
    },
    { unknowns: 'ignore' }
  );
  const agent = new Agent({ connect: { rejectUnauthorized: false } });
  try {
    const date = new Date().toUTCString();
    const response = await fetch(`${MOCK_IDP_UIAM_COSMOS_DB_URL}/${API_KEYS_LINK}/docs`, {
      method: 'POST',
      headers: {
        authorization: signQuery(date),
        'x-ms-date': date,
        'x-ms-version': '2018-12-31',
        'x-ms-documentdb-isquery': 'true',
        'x-ms-documentdb-query-enablecrosspartition': 'true',
        'content-type': 'application/query+json',
      },
      body: JSON.stringify({
        query: 'SELECT c.creator, c.creator_type FROM c WHERE c.id = @id',
        parameters: [{ name: '@id', value: keyId }],
      }),
      dispatcher: agent,
    });
    expect(response.status).toBe(200);

    const {
      Documents: [creator],
    } = queryResponseSchema.validate(await response.json());
    return creator;
  } finally {
    await agent.close();
  }
};
