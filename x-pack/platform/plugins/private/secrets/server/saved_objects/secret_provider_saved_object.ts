/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v5 as uuidv5 } from 'uuid';
import { schema } from '@kbn/config-schema';
import type { TypeOf } from '@kbn/config-schema';
import type { SavedObjectsServiceSetup } from '@kbn/core/server';
import type { EncryptedSavedObjectsPluginSetup } from '@kbn/encrypted-saved-objects-plugin/server';
import {
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_PROVIDER_ID_MAX_LENGTH,
  SECRET_PROVIDER_ID_MIN_LENGTH,
  SECRET_PROVIDER_NAME_MAX_LENGTH,
  SECRET_VALUE_MAX_LENGTH,
} from '@kbn/secrets';

export const SECRET_PROVIDER_SAVED_OBJECT_TYPE = 'secret-provider';

const PROFILE_ID_MAX_LENGTH = 1024;
const TIMESTAMP_MAX_LENGTH = 64;
const PROVIDER_TYPE_MAX_LENGTH = 64;
export const SECRET_PROVIDER_AUTH_TYPE_MAX_LENGTH = 64;
/** More credential fields than any provider type has, each at most as long as a secret value. */
export const SECRET_PROVIDER_CREDENTIAL_FIELDS_MAX = 10;
export const SECRET_PROVIDER_CREDENTIAL_FIELD_NAME_MAX_LENGTH = 64;
// The schema sees the stored credentials: the base64 ciphertext of the credential fields as JSON.
// JSON takes at most six bytes per character, which base64 turns into eight, and encryption adds a
// short header.
const ENCRYPTED_CREDENTIALS_MAX_LENGTH =
  8 *
    SECRET_PROVIDER_CREDENTIAL_FIELDS_MAX *
    (SECRET_PROVIDER_CREDENTIAL_FIELD_NAME_MAX_LENGTH + SECRET_VALUE_MAX_LENGTH + 8) +
  1024;

const secretProviderSchemaV1 = schema.object({
  id: schema.string({
    minLength: SECRET_PROVIDER_ID_MIN_LENGTH,
    maxLength: SECRET_PROVIDER_ID_MAX_LENGTH,
  }),
  name: schema.string({ minLength: 1, maxLength: SECRET_PROVIDER_NAME_MAX_LENGTH }),
  description: schema.maybe(schema.string({ maxLength: SECRET_DESCRIPTION_MAX_LENGTH })),
  // The schema lists neither the provider types nor their auth types and config, so that a new
  // type or auth type needs no new model version. All are checked with the rules of the type when
  // a provider is written and when it is read.
  type: schema.string({ minLength: 1, maxLength: PROVIDER_TYPE_MAX_LENGTH }),
  authType: schema.string({ minLength: 1, maxLength: SECRET_PROVIDER_AUTH_TYPE_MAX_LENGTH }),
  config: schema.object({}, { unknowns: 'allow' }),
  credentials: schema.string({ minLength: 1, maxLength: ENCRYPTED_CREDENTIALS_MAX_LENGTH }),
  createdBy: schema.nullable(schema.string({ maxLength: PROFILE_ID_MAX_LENGTH })),
  createdAt: schema.string({ maxLength: TIMESTAMP_MAX_LENGTH }),
  updatedBy: schema.nullable(schema.string({ maxLength: PROFILE_ID_MAX_LENGTH })),
  updatedAt: schema.string({ maxLength: TIMESTAMP_MAX_LENGTH }),
});

/**
 * One secret provider of one space as a read returns it, before its type, auth type and config
 * are checked. The credential fields, such as an access key, are encrypted as a whole: a read that
 * decrypts returns them, and one that does not returns none.
 */
export interface SecretProviderAttributes extends Omit<
  TypeOf<typeof secretProviderSchemaV1>,
  'config' | 'credentials'
> {
  readonly config: unknown;
  readonly credentials?: unknown;
}

const ATTRIBUTES_TO_ENCRYPT = ['credentials'] as const;
// What the credentials are for: they decrypt only on the provider, of the type and with the auth
// type and the config they were stored with, so they cannot be pointed at another endpoint, or
// read as the credentials of another auth type, by editing the saved object. A provider is always
// written whole, never partially updated, and any future migration that reshapes `authType` or
// `config` must use `encryptedSavedObjects.createModelVersion` so the credentials are
// re-encrypted with the new AAD.
const ATTRIBUTES_INCLUDED_IN_AAD = ['id', 'type', 'authType', 'config'] as const;

/** Fixed namespace, so one provider id in one space always gets the same saved object id. */
const SECRET_PROVIDER_ID_NAMESPACE = 'b6a0f3d2-41c7-4e0b-9f65-7d2a8c3e5b14';

/**
 * Encrypted saved objects accept only UUID ids, so the saved object id is a UUIDv5 of the space
 * and the provider id, which makes a provider id unique in its space as a storage guarantee.
 */
export const getSecretProviderSavedObjectId = ({
  spaceId,
  id,
}: {
  spaceId: string;
  id: string;
}): string => uuidv5(`${spaceId}:${id}`, SECRET_PROVIDER_ID_NAMESPACE);

/** Registers the secret provider type with Core and its `credentials` with encrypted saved objects. */
export const registerSecretProviderType = ({
  savedObjects,
  encryptedSavedObjects,
}: {
  savedObjects: SavedObjectsServiceSetup;
  encryptedSavedObjects: EncryptedSavedObjectsPluginSetup;
}): void => {
  savedObjects.registerType({
    name: SECRET_PROVIDER_SAVED_OBJECT_TYPE,
    hidden: true,
    // A provider lives in one space. `multiple-isolated` ids are unique across spaces, which is
    // why the saved object id is derived from the space as well as the provider id.
    namespaceType: 'multiple-isolated',
    // Nothing searches on an attribute: a provider is read by its id, and lists read the whole
    // space.
    mappings: {
      dynamic: false,
      properties: {},
    },
    // A provider holds credentials, which never leave their Kibana: it does not export or import.
    management: { importableAndExportable: false },
    modelVersions: {
      1: {
        changes: [],
        schemas: {
          forwardCompatibility: secretProviderSchemaV1.extends({}, { unknowns: 'ignore' }),
          create: secretProviderSchemaV1,
        },
      },
    },
  });

  encryptedSavedObjects.registerType({
    type: SECRET_PROVIDER_SAVED_OBJECT_TYPE,
    // The saved object id is derived from the space and the provider id, so that a provider id is
    // unique in its space.
    enforceRandomId: false,
    attributesToEncrypt: new Set(ATTRIBUTES_TO_ENCRYPT),
    attributesToIncludeInAAD: new Set(ATTRIBUTES_INCLUDED_IN_AAD),
  });
};
