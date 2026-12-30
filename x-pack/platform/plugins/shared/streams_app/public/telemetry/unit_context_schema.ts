/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RootSchema } from '@elastic/ebt';
import type { StreamsUnitContext } from './unit_types';

// Kept out of unit_schemas.ts, which loads lazily. The context provider registers in plugin setup.
export const streamsUnitContextSchema: RootSchema<StreamsUnitContext> = {
  unit_id: {
    type: 'keyword',
    _meta: {
      description: 'A SHA-256 hash of the unit ID. The recipe is in hash_unit_id.ts',
      optional: true,
    },
  },
  user_role: {
    type: 'keyword',
    _meta: { description: 'The role of the user in Streams: viewer or editor', optional: true },
  },
};
