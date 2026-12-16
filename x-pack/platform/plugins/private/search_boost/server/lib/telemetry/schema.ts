/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MakeSchemaFrom } from '@kbn/usage-collection-plugin/server';
import type { SearchBoostTelemetry } from './types';

// Written out in full: the telemetry extractor reads this statically, so helpers can't build it.
export const searchBoostSchema: MakeSchemaFrom<SearchBoostTelemetry> = {
  default_profiles: {
    indices: {
      type: 'keyword',
      _meta: {
        description:
          'Whether the project default for indices points to a builtin, custom or converted profile, or none when there is no default.',
      },
    },
    data_streams: {
      type: 'keyword',
      _meta: {
        description:
          'Whether the project default for data streams points to a builtin, custom or converted profile, or none when there is no default.',
      },
    },
  },
  indices_rules: {
    count: {
      type: 'long',
      _meta: { description: 'Number of active boost rules for indices.' },
    },
  },
  data_streams_rules: {
    count: {
      type: 'long',
      _meta: { description: 'Number of active boost rules for data streams.' },
    },
  },
};
