/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';

/**
 * Unencrypted non-secret metadata for an API-key execution credential.
 * `esKeyId` and `uiamKeyId` are indexed so `invalidate_api_keys_task` can verify
 * whether a key is still referenced by a live credential before revoking it.
 */
export const executionCredentialApiKeysMetaSchemaV1 = schema.object({
  createdByUser: schema.boolean(),
  esKeyId: schema.maybe(schema.string()),
  uiamKeyId: schema.maybe(schema.string()),
  uiamExternal: schema.maybe(schema.boolean()),
  userProfileId: schema.maybe(schema.string()),
  userName: schema.maybe(schema.string()),
});

export type ExecutionCredentialApiKeysMeta = TypeOf<typeof executionCredentialApiKeysMetaSchemaV1>;

/**
 * Decrypted shape of the encrypted `secrets` attribute, aligned 1-to-1 with
 * `ApiKeys` in the shared execution credential model.
 */
export interface ExecutionCredentialSecrets {
  es?: { id: string; encoded: string };
  uiam?: { id?: string; secret: string; external: boolean };
}

export const executionCredentialSchemaV1 = schema.object({
  credentialType: schema.literal('api_keys'),
  ownerType: schema.string(),
  spaceId: schema.string(),
  params: schema.recordOf(schema.string(), schema.any()),
  apiKeys: schema.maybe(executionCredentialApiKeysMetaSchemaV1),
  // Encrypted at rest by ESO as a ciphertext string; decrypted in memory as `ExecutionCredentialSecrets`.
  secrets: schema.maybe(schema.string()),
});

export type SerializedExecutionCredential = TypeOf<typeof executionCredentialSchemaV1>;

export interface ExecutionCredentialAttributes extends Omit<
  SerializedExecutionCredential,
  'secrets'
> {
  secrets?: ExecutionCredentialSecrets;
}
