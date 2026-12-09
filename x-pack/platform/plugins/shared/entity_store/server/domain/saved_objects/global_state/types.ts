/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsFullModelVersion } from '@kbn/core-saved-objects-server';
import type { SavedObjectsType } from '@kbn/core/server';
import { schema } from '@kbn/config-schema';
import {
  LOG_EXTRACTION_MAX_TIME_WINDOW_SIZE_DEFAULT,
  LOG_EXTRACTION_MAX_LOGS_PER_WINDOW_DEFAULT,
  LOG_EXTRACTION_CAP_BEHAVIOR_DEFAULT,
  LOG_EXTRACTION_INGEST_CONCURRENCY_MAX,
  DEFAULT_HISTORY_SNAPSHOT_RETENTION_DAYS,
  MAX_HISTORY_SNAPSHOT_RETENTION_DAYS,
  MAX_EXCLUDED_USER_NAMES,
} from './constants';

export const EntityStoreGlobalStateTypeName = 'entity-store-global-state';

export const EntityStoreGlobalStateTypeMappings: SavedObjectsType['mappings'] = {
  dynamic: false,
  // we are not searching by any fields, so we can keep the mappings empty
  properties: {},
};

const historySnapshotSchema = schema.object({
  status: schema.oneOf([schema.literal('started'), schema.literal('stopped')]),
  frequency: schema.string(),
  lastExecutionTimestamp: schema.maybe(schema.string()),
  lastError: schema.maybe(
    schema.object({
      message: schema.string(),
      timestamp: schema.maybe(schema.string()),
    })
  ),
});

const logExtractionSchemaV1 = schema.object({
  filter: schema.maybe(schema.string()),
  // large max size to avoid unbounded array validation
  additionalIndexPatterns: schema.maybe(schema.arrayOf(schema.string(), { maxSize: 10000 })),
  fieldHistoryLength: schema.maybe(schema.number()),
  lookbackPeriod: schema.maybe(schema.string()),
  delay: schema.maybe(schema.string()),
  docsLimit: schema.maybe(schema.number()),
  maxLogsPerPage: schema.maybe(schema.number()),
  timeout: schema.maybe(schema.string()),
  frequency: schema.maybe(schema.string()),
});

const globalStateSchemaV1 = schema.object({
  historySnapshot: historySnapshotSchema,
  logsExtraction: logExtractionSchemaV1,
});

const version1: SavedObjectsFullModelVersion = {
  changes: [],
  schemas: {
    create: globalStateSchemaV1,
    forwardCompatibility: globalStateSchemaV1.extends({}, { unknowns: 'ignore' }),
  },
};

const logExtractionSchemaV2 = logExtractionSchemaV1.extends({
  excludedIndexPatterns: schema.maybe(schema.arrayOf(schema.string(), { maxSize: 10000 })),
  maxTimeWindowSize: schema.maybe(schema.string()),
});

const globalStateSchemaV2 = globalStateSchemaV1.extends({
  logsExtraction: logExtractionSchemaV2,
});

const version2: SavedObjectsFullModelVersion = {
  changes: [
    {
      type: 'data_backfill',
      backfillFn: () => ({
        attributes: {
          logsExtraction: {
            excludedIndexPatterns: [],
            maxTimeWindowSize: LOG_EXTRACTION_MAX_TIME_WINDOW_SIZE_DEFAULT,
          },
        },
      }),
    },
  ],
  schemas: {
    create: globalStateSchemaV2,
    forwardCompatibility: globalStateSchemaV2.extends({}, { unknowns: 'ignore' }),
  },
};

const logExtractionSchemaV3 = logExtractionSchemaV2.extends({
  maxLogsPerWindow: schema.maybe(schema.number()),
  maxLogsPerWindowCapBehavior: schema.maybe(
    schema.oneOf([schema.literal('defer'), schema.literal('drop')] as const)
  ),
});

const globalStateSchemaV3 = globalStateSchemaV2.extends({
  logsExtraction: logExtractionSchemaV3,
});

const version3: SavedObjectsFullModelVersion = {
  changes: [
    {
      type: 'data_backfill',
      backfillFn: () => ({
        attributes: {
          logsExtraction: {
            maxLogsPerWindow: LOG_EXTRACTION_MAX_LOGS_PER_WINDOW_DEFAULT,
            maxLogsPerWindowCapBehavior: LOG_EXTRACTION_CAP_BEHAVIOR_DEFAULT,
          },
        },
      }),
    },
  ],
  schemas: {
    create: globalStateSchemaV3,
    forwardCompatibility: globalStateSchemaV3.extends({}, { unknowns: 'ignore' }),
  },
};

const globalStateSchemaV4 = globalStateSchemaV3.extends({
  defaultsVersion: schema.maybe(
    schema.oneOf([schema.literal('legacy'), schema.literal('latest')] as const)
  ),
});

const version4: SavedObjectsFullModelVersion = {
  changes: [
    {
      type: 'data_backfill',
      backfillFn: () => ({
        // docs written before the overrides format have the defaults of that era baked into
        // logsExtraction; mark them so reads strip those values (see legacy_defaults.ts).
        // Every write of the new format re-stamps 'latest'.
        attributes: {
          defaultsVersion: 'legacy',
        },
      }),
    },
  ],
  schemas: {
    create: globalStateSchemaV4,
    forwardCompatibility: globalStateSchemaV4.extends({}, { unknowns: 'ignore' }),
  },
};

const historySnapshotSchemaV5 = historySnapshotSchema.extends({
  retentionDays: schema.maybe(schema.number({ min: 1, max: MAX_HISTORY_SNAPSHOT_RETENTION_DAYS })),
});

const globalStateSchemaV5 = globalStateSchemaV4.extends({
  historySnapshot: historySnapshotSchemaV5,
});

const version5: SavedObjectsFullModelVersion = {
  changes: [
    {
      type: 'data_backfill',
      backfillFn: () => ({
        attributes: {
          historySnapshot: {
            retentionDays: DEFAULT_HISTORY_SNAPSHOT_RETENTION_DAYS,
          },
        },
      }),
    },
  ],
  schemas: {
    create: globalStateSchemaV5,
    forwardCompatibility: globalStateSchemaV5.extends({}, { unknowns: 'ignore' }),
  },
};

const globalStateSchemaV6 = globalStateSchemaV5.extends({
  excludedUserNames: schema.maybe(
    schema.arrayOf(schema.string(), { maxSize: MAX_EXCLUDED_USER_NAMES })
  ),
});

const version6: SavedObjectsFullModelVersion = {
  changes: [
    {
      type: 'data_backfill',
      backfillFn: () => ({
        attributes: {
          excludedUserNames: [],
        },
      }),
    },
  ],
  schemas: {
    create: globalStateSchemaV6,
    forwardCompatibility: globalStateSchemaV6.extends({}, { unknowns: 'ignore' }),
  },
};

const logExtractionSchemaV7 = logExtractionSchemaV3.extends({
  ingestConcurrency: schema.maybe(
    schema.number({ min: 1, max: LOG_EXTRACTION_INGEST_CONCURRENCY_MAX })
  ),
});

const globalStateSchemaV7 = globalStateSchemaV6.extends({
  logsExtraction: logExtractionSchemaV7,
});

// Adds logsExtraction.ingestConcurrency. Optional, so older documents stay valid with no backfill.
// Not queried, so no mappings addition.
const version7: SavedObjectsFullModelVersion = {
  changes: [],
  schemas: {
    create: globalStateSchemaV7,
    forwardCompatibility: globalStateSchemaV7.extends({}, { unknowns: 'ignore' }),
  },
};

export const EntityStoreGlobalStateType: SavedObjectsType = {
  name: EntityStoreGlobalStateTypeName,
  hidden: false,
  namespaceType: 'multiple-isolated',
  mappings: EntityStoreGlobalStateTypeMappings,
  modelVersions: {
    1: version1,
    2: version2,
    3: version3,
    4: version4,
    5: version5,
    6: version6,
    7: version7,
  },
  hiddenFromHttpApis: true,
};
