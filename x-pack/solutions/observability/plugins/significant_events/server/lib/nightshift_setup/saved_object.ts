/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsType } from '@kbn/core/server';
import { schema, type TypeOf } from '@kbn/config-schema';

/**
 * One document per space with the progress of the automatic Nightshift setup. The type is
 * space-isolated, so the fixed id exists once in every space. Statuses are free-form strings so a
 * newer node can store one an older node does not know yet; readers narrow them.
 */
export const NIGHTSHIFT_SETUP_STATE_SO_TYPE = 'nightshift-setup-state';
export const NIGHTSHIFT_SETUP_STATE_SO_ID = 'nightshift-setup-state';

/** Far above any realistic catalog; bounds the arrays for the saved object schema checks. */
const MAX_ENTRIES = 1000;

const errorSchema = schema.object({ code: schema.string(), message: schema.string() });

const attributesV1 = schema.object({
  status: schema.string(),
  startedAt: schema.maybe(schema.string()),
  updatedAt: schema.maybe(schema.string()),
  discovery: schema.object({
    status: schema.string(),
    error: schema.maybe(errorSchema),
    proposedCount: schema.number(),
    duplicateCount: schema.number(),
    createdSourceIds: schema.arrayOf(schema.string(), { maxSize: MAX_ENTRIES }),
    rejected: schema.arrayOf(schema.object({ title: schema.string(), reason: schema.string() }), {
      maxSize: MAX_ENTRIES,
    }),
  }),
  generation: schema.object({
    status: schema.string(),
    error: schema.maybe(errorSchema),
    scheduledSourceIds: schema.arrayOf(schema.string(), { maxSize: MAX_ENTRIES }),
    failedSourceIds: schema.arrayOf(schema.string(), { maxSize: MAX_ENTRIES }),
  }),
});

export type NightshiftSetupStateAttributes = TypeOf<typeof attributesV1>;

export const nightshiftSetupStateSavedObjectType: SavedObjectsType = {
  name: NIGHTSHIFT_SETUP_STATE_SO_TYPE,
  hidden: true,
  namespaceType: 'single',
  mappings: {
    dynamic: false,
    properties: {
      status: { type: 'keyword', ignore_above: 1024 },
    },
  },
  management: { importableAndExportable: false },
  modelVersions: {
    '1': {
      changes: [],
      schemas: {
        forwardCompatibility: attributesV1.extends({}, { unknowns: 'ignore' }),
        create: attributesV1,
      },
    },
  },
};
