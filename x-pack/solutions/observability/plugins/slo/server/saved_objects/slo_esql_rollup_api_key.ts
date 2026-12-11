/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { SavedObjectsType } from '@kbn/core-saved-objects-server';
import type { EncryptedSavedObjectTypeRegistration } from '@kbn/encrypted-saved-objects-plugin/server';

export const SO_SLO_ESQL_ROLLUP_API_KEY_TYPE = 'slo-esql-rollup-api-key';

const sloEsqlRollupApiKeyAttributesSchema = {
  sloId: schema.string({ maxLength: 255 }),
  apiKeyId: schema.string({ maxLength: 255 }),
  apiKey: schema.string({ maxLength: 1024 }),
};

export const sloEsqlRollupApiKey: SavedObjectsType = {
  name: SO_SLO_ESQL_ROLLUP_API_KEY_TYPE,
  hidden: true,
  namespaceType: 'agnostic',
  modelVersions: {
    1: {
      changes: [],
      schemas: {
        create: schema.object(sloEsqlRollupApiKeyAttributesSchema),
        forwardCompatibility: schema.object(sloEsqlRollupApiKeyAttributesSchema, {
          unknowns: 'ignore',
        }),
      },
    },
  },
  mappings: {
    dynamic: false,
    properties: {},
  },
  management: {
    importableAndExportable: false,
  },
};

// the key is bound to the SLO and to its own id, which never change for a stored key
export const sloEsqlRollupApiKeyEncryption: EncryptedSavedObjectTypeRegistration = {
  type: SO_SLO_ESQL_ROLLUP_API_KEY_TYPE,
  attributesToEncrypt: new Set(['apiKey']),
  attributesToIncludeInAAD: new Set(['sloId', 'apiKeyId']),
};
