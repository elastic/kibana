/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsModelVersionMap } from '@kbn/core-saved-objects-server';
import {
  externalSourceAttributesSchemaV1,
  externalSourceAttributesSchemaV2,
} from '../schemas/external_source_attributes';

export const externalSourceModelVersions: SavedObjectsModelVersionMap = {
  '1': {
    changes: [],
    schemas: {
      forwardCompatibility: externalSourceAttributesSchemaV1.extends({}, { unknowns: 'ignore' }),
      create: externalSourceAttributesSchemaV1,
    },
  },
  '2': {
    /**
     * Adds `enabled`. Every existing external source is backfilled with `true`: it was created
     * with inbound events on for its connector, and a source whose connector has inbound events
     * off already rejects events at ingest, so its behavior does not change.
     *
     * Not indexed, so there is no mappings change. The enabled state is read together with the
     * rest of the external source, not searched for.
     */
    changes: [
      {
        type: 'data_backfill',
        backfillFn: () => ({ attributes: { enabled: true } }),
      },
    ],
    schemas: {
      forwardCompatibility: externalSourceAttributesSchemaV2.extends({}, { unknowns: 'ignore' }),
      create: externalSourceAttributesSchemaV2,
    },
  },
};
