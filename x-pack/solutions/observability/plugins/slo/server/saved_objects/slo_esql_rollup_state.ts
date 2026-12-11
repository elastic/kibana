/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { SavedObjectsType } from '@kbn/core-saved-objects-server';

export const SO_SLO_ESQL_ROLLUP_STATE_TYPE = 'slo-esql-rollup-state';

export const getEsqlRollupStateId = (sloId: string, revision: number): string =>
  `${sloId}-${revision}`;

export const ESQL_ROLLUP_STATE_LAST_ERROR_MAX_LENGTH = 10000;

const sloEsqlRollupStateAttributesSchema = {
  sloId: schema.string({ maxLength: 255 }),
  revision: schema.number(),
  spaceId: schema.string({ maxLength: 255 }),
  checkpoint: schema.maybe(schema.string({ maxLength: 64 })),
  lastAttemptAt: schema.maybe(schema.string({ maxLength: 64 })),
  lastSuccessAt: schema.maybe(schema.string({ maxLength: 64 })),
  lastError: schema.maybe(schema.string({ maxLength: ESQL_ROLLUP_STATE_LAST_ERROR_MAX_LENGTH })),
};

export const sloEsqlRollupState: SavedObjectsType = {
  name: SO_SLO_ESQL_ROLLUP_STATE_TYPE,
  hidden: true,
  namespaceType: 'agnostic',
  modelVersions: {
    1: {
      changes: [],
      schemas: {
        create: schema.object(sloEsqlRollupStateAttributesSchema),
        update: schema.object(sloEsqlRollupStateAttributesSchema),
        forwardCompatibility: schema.object(sloEsqlRollupStateAttributesSchema, {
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
    displayName: 'SLO ES|QL rollup state',
    importableAndExportable: false,
  },
};
