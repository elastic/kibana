/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { SavedObjectsType } from '@kbn/core/server';
import type { OwnedService, Team } from '../../common/ownership';

export const NIGHTSHIFT_OWNERSHIP_SO_TYPE = 'nightshift-ownership';

// One ownership object per space (legacy). Path A stores records in Elasticsearch
// (`.kibana-nightshift-ownership`); this SO type stays registered but unused.
export const NIGHTSHIFT_OWNERSHIP_SO_ID = 'ownership';

export interface NightshiftOwnershipAttributes {
  teams: Team[];
  /** Services no team holds yet (a team's own services are kept on the team). */
  services?: OwnedService[];
}

const attributesSchemaV1 = schema.object({
  teams: schema.arrayOf(schema.object({}, { unknowns: 'allow' }), { maxSize: 500 }),
});

const attributesSchemaV2 = attributesSchemaV1.extends({
  services: schema.maybe(
    schema.arrayOf(schema.object({}, { unknowns: 'allow' }), { maxSize: 2000 })
  ),
});

export const nightshiftOwnershipSavedObjectType: SavedObjectsType<NightshiftOwnershipAttributes> = {
  name: NIGHTSHIFT_OWNERSHIP_SO_TYPE,
  hidden: true,
  namespaceType: 'single',
  mappings: {
    dynamic: false,
    properties: {},
  },
  management: {
    importableAndExportable: false,
  },
  modelVersions: {
    1: {
      changes: [],
      schemas: {
        create: attributesSchemaV1,
        forwardCompatibility: attributesSchemaV1.extends({}, { unknowns: 'ignore' }),
      },
    },
    // Adds the ownerless services. The mappings are dynamic: false, so nothing to migrate.
    2: {
      changes: [],
      schemas: {
        create: attributesSchemaV2,
        forwardCompatibility: attributesSchemaV2.extends({}, { unknowns: 'ignore' }),
      },
    },
  },
};
