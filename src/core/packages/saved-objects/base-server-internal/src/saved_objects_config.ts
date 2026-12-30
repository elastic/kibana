/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { valid } from 'semver';
import type { ConfigDeprecationProvider } from '@kbn/config';
import type { TypeOf } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';
import type { ServiceConfigDescriptor } from '@kbn/core-base-server-internal';
import buffer from 'buffer';

const migrationSchema = schema.object({
  algorithm: schema.oneOf([schema.literal('v2'), schema.literal('zdt')], {
    defaultValue: 'v2',
  }),
  batchSize: schema.number({ defaultValue: 1_000 }),
  maxBatchSizeBytes: schema.byteSize({ defaultValue: '100mb' }), // 100mb is the default http.max_content_length Elasticsearch config value
  maxReadBatchSizeBytes: schema.byteSize({
    defaultValue: buffer.constants.MAX_STRING_LENGTH,
    max: buffer.constants.MAX_STRING_LENGTH,
  }),
  discardUnknownObjects: schema.maybe(
    schema.string({
      validate: (value: string) =>
        valid(value) ? undefined : 'The value is not a valid semantic version',
    })
  ),
  discardCorruptObjects: schema.maybe(
    schema.string({
      validate: (value: string) =>
        valid(value) ? undefined : 'The value is not a valid semantic version',
    })
  ),
  scrollDuration: schema.string({ defaultValue: '15m' }),
  pollInterval: schema.number({ defaultValue: 1_500 }),
  skip: schema.boolean({ defaultValue: false }),
  retryAttempts: schema.number({ defaultValue: 15 }),
  /**
   * ZDT algorithm specific options
   */
  zdt: schema.object({
    /**
     * The delay that the migrator will wait for, in seconds, when updating the
     * index mapping's meta to let the other nodes pickup the changes.
     */
    metaPickupSyncDelaySec: schema.number({ min: 1, defaultValue: 5 }),
    /**
     * The document migration phase will be run from instances with any of the specified roles.
     *
     * This is mostly used for testing environments and integration tests were
     * we have full control over a single node Kibana deployment.
     *
     * Defaults to ["migrator"]
     */
    // codeql[js/kibana/unbounded-array-in-schema] Config from kibana.yml, not user HTTP input
    runOnRoles: schema.arrayOf(schema.string(), { defaultValue: ['migrator'] }),
  }),
  /**
   * When enabled, migration progress logs are buffered and only emitted if the migration fails,
   * which reduces log volume during successful startups at the cost of losing visibility while a
   * migration is stuck or fails via FATAL / timeout (the buffer is only dumped on uncaught
   * exceptions). Defaults to `false` so migration steps are logged continuously; Serverless
   * re-enables it via config to keep startup logs quiet across its frequent releases.
   */
  useCumulativeLogger: schema.boolean({ defaultValue: false }),
  /**
   * Only applies to the `v2` algorithm. After the first successful migration of the process,
   * Kibana looks for saved object indices left behind by past upgrades (e.g. `.kibana_2`,
   * `.kibana_7.17.0_001-reindexed-for-9`). They cannot be used for rollbacks, but each one still
   * costs cluster shards.
   * - `'warn'`: dry run. Logs a single warning listing what would be deleted and what is kept.
   * - `true`: deletes them and logs the same summary.
   * - `false`: does nothing.
   */
  cleanupOutdatedIndices: schema.oneOf([schema.boolean(), schema.literal('warn')], {
    defaultValue: 'warn',
  }),
  /**
   * An outdated index is only deleted once it was created, and last updated, at least this many
   * days ago.
   */
  cleanupOutdatedIndicesMinAgeDays: schema.number({ min: 0, defaultValue: 30 }),
  /**
   * List of WIP (work-in-progress) saved object type names that Kibana is explicitly allowed to
   * start with. Kibana will refuse to start if any type listed in `wip_types.json` is registered
   * but absent from this list. Intended for development environments only; do not use in production.
   *
   * Intentionally optional so that migration internals, which do not need this field, are unaffected
   * by its presence in the config type.
   */
  // codeql[js/kibana/unbounded-array-in-schema] Config from kibana.yml, not user HTTP input
  allowWipTypes: schema.maybe(schema.arrayOf(schema.string(), { maxSize: 50 })),
});

export type SavedObjectsMigrationConfigType = TypeOf<typeof migrationSchema>;

export const savedObjectsMigrationConfig: ServiceConfigDescriptor<SavedObjectsMigrationConfigType> =
  {
    path: 'migrations',
    schema: migrationSchema,
  };

const soSchema = schema.object({
  maxImportPayloadBytes: schema.byteSize({ defaultValue: 26_214_400 }),
  maxImportExportSize: schema.number({ defaultValue: 10_000 }),
  /* @internal Conditionally set default, dependening on if kibana's running from a dist build or not */
  allowHttpApiAccess: schema.conditional(
    schema.contextRef('dist'),
    true,
    schema.boolean({ defaultValue: true }),
    schema.boolean({ defaultValue: false })
  ),
  /* Unsafe: lets `GET /api/saved_objects/_find` aggregations expose private space IDs and encrypted attributes */
  allowUnsafeFindAggregations: schema.boolean({ defaultValue: false }),
});

export type SavedObjectsConfigType = TypeOf<typeof soSchema>;

const deprecations: ConfigDeprecationProvider = ({ deprecate, unused }) => [
  unused('enableAccessControl', { level: 'warning' }),
  deprecate('allowUnsafeFindAggregations', '10.0.0', {
    level: 'critical',
    message:
      'Configuring "savedObjects.allowUnsafeFindAggregations" is deprecated and will be removed in 10.0.0. ' +
      'When enabled, aggregations on "GET /api/saved_objects/_find" can expose private space IDs and encrypted attributes. ' +
      'Update callers to stop using "top_hits" or "namespace"/"namespaces" aggregations on "GET /api/saved_objects/_find", then remove this setting.',
    correctiveActions: {
      manualSteps: [
        'Update callers of "GET /api/saved_objects/_find" to remove "top_hits" aggregations and aggregations on the "namespace" or "namespaces" fields.',
        'Remove "savedObjects.allowUnsafeFindAggregations" from the Kibana config file, CLI flag, or environment variable (in Docker only) before upgrading to 10.0.0.',
      ],
    },
  }),
];

export const savedObjectsConfig: ServiceConfigDescriptor<SavedObjectsConfigType> = {
  path: 'savedObjects',
  schema: soSchema,
  deprecations,
};

export class SavedObjectConfig {
  public maxImportPayloadBytes: number;
  public maxImportExportSize: number;
  /* @internal depend on env: see https://github.com/elastic/dev/issues/2200 */
  public allowHttpApiAccess: boolean;
  public migration: SavedObjectsMigrationConfigType;
  public allowUnsafeFindAggregations: boolean;

  constructor(
    rawConfig: SavedObjectsConfigType,
    rawMigrationConfig: SavedObjectsMigrationConfigType
  ) {
    this.maxImportPayloadBytes = rawConfig.maxImportPayloadBytes.getValueInBytes();
    this.maxImportExportSize = rawConfig.maxImportExportSize;
    this.migration = rawMigrationConfig;
    this.allowHttpApiAccess = rawConfig.allowHttpApiAccess;
    this.allowUnsafeFindAggregations = rawConfig.allowUnsafeFindAggregations;
  }
}
