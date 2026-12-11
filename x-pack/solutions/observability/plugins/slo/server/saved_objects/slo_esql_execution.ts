/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { SavedObjectsType } from '@kbn/core-saved-objects-server';
import type { EncryptedSavedObjectTypeRegistration } from '@kbn/encrypted-saved-objects-plugin/server';

export const SO_SLO_ESQL_EXECUTION_TYPE = 'slo-esql-execution';

export const getEsqlExecutionId = (sloId: string, revision: number): string =>
  `${sloId}-${revision}`;

export const ESQL_EXECUTION_LAST_ERROR_MAX_LENGTH = 10000;

export const ESQL_EXECUTION_ATTRIBUTES_TO_ENCRYPT = ['apiKey'] as const;
// the key is bound to the SLO revision it was granted for and to its own id, none of which change
export const ESQL_EXECUTION_ATTRIBUTES_INCLUDED_IN_AAD = ['sloId', 'revision', 'apiKeyId'] as const;

const sloEsqlExecutionAttributesSchema = {
  sloId: schema.string({ maxLength: 255 }),
  revision: schema.number(),
  spaceId: schema.string({ maxLength: 255 }),
  apiKeyId: schema.string({ maxLength: 255 }),
  apiKey: schema.string({ maxLength: 1024 }),
  checkpoint: schema.maybe(schema.string({ maxLength: 64 })),
  lastAttemptAt: schema.maybe(schema.string({ maxLength: 64 })),
  lastSuccessAt: schema.maybe(schema.string({ maxLength: 64 })),
  // null clears the error of a previous run through a partial update
  lastError: schema.maybe(
    schema.nullable(schema.string({ maxLength: ESQL_EXECUTION_LAST_ERROR_MAX_LENGTH }))
  ),
};

export const sloEsqlExecution: SavedObjectsType = {
  name: SO_SLO_ESQL_EXECUTION_TYPE,
  hidden: true,
  namespaceType: 'agnostic',
  modelVersions: {
    1: {
      changes: [],
      schemas: {
        create: schema.object(sloEsqlExecutionAttributesSchema),
        update: schema.object(sloEsqlExecutionAttributesSchema),
        forwardCompatibility: schema.object(sloEsqlExecutionAttributesSchema, {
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
    displayName: 'SLO ES|QL execution',
    importableAndExportable: false,
  },
};

export const sloEsqlExecutionEncryption: EncryptedSavedObjectTypeRegistration = {
  type: SO_SLO_ESQL_EXECUTION_TYPE,
  attributesToEncrypt: new Set(ESQL_EXECUTION_ATTRIBUTES_TO_ENCRYPT),
  attributesToIncludeInAAD: new Set(ESQL_EXECUTION_ATTRIBUTES_INCLUDED_IN_AAD),
  // one document per SLO revision, addressed by `${sloId}-${revision}`
  enforceRandomId: false,
};
