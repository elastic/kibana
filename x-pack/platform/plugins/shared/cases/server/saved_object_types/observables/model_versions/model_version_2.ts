/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsFullModelVersion } from '@kbn/core-saved-objects-server';
import { modelVersion1 } from './model_version_1';

/**
 * Indexes the value a second time as a `wildcard` field, so a search for part of a value reads
 * only the objects holding its 3-character pieces instead of every distinct value. The
 * attributes do not change.
 */
export const modelVersion2: SavedObjectsFullModelVersion = {
  changes: [
    {
      type: 'mappings_addition',
      addedMappings: {
        value: {
          type: 'keyword',
          ignore_above: 1024,
          fields: {
            wildcard: {
              type: 'wildcard',
              ignore_above: 1024,
            },
          },
        },
      },
    },
  ],
  schemas: modelVersion1.schemas,
};
