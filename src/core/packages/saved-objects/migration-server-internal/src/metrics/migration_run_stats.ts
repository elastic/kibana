/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Semver from 'semver';
import {
  modelVersionVirtualMajor,
  type IndexMappingMeta,
  type VirtualVersionMap,
} from '@kbn/core-saved-objects-base-server-internal';
import type { BulkOperationBatch } from '../model/create_batches';

/**
 * What a single migrator (one SO index) did during a migration run.
 * Mutated by the state machines as stages complete, then recorded as metrics.
 */
export interface MigrationRunStats {
  /** The migrator created the index (fresh deployment) */
  indexCreated: boolean;
  /** The migrator updated the index mappings (and their `_meta`) */
  mappingsUpdated: boolean;
  /** Number of documents that were transformed and written back to the index */
  documentsMigrated: number;
  /** Number of model versions introduced, per SO type */
  modelVersionsPerType: Record<string, number>;
}

export type MigrationOutcome =
  | 'noop'
  | 'index_created'
  | 'mappings_updated'
  | 'documents_migrated'
  | 'failed';

export const createMigrationRunStats = (): MigrationRunStats => ({
  indexCreated: false,
  mappingsUpdated: false,
  documentsMigrated: 0,
  modelVersionsPerType: {},
});

/**
 * Returns the most significant thing a migrator did during a run.
 */
export const getMigrationOutcome = (stats: MigrationRunStats): MigrationOutcome => {
  if (stats.indexCreated) {
    return 'index_created';
  }
  if (stats.documentsMigrated > 0) {
    return 'documents_migrated';
  }
  if (stats.mappingsUpdated) {
    return 'mappings_updated';
  }
  return 'noop';
};

export const getModelVersionsIntroduced = (stats: MigrationRunStats): number =>
  Object.values(stats.modelVersionsPerType).reduce((sum, count) => sum + count, 0);

/**
 * Number of documents written (indexed) by the given bulk batch. Delete operations
 * (for discarded corrupt documents) are not counted.
 */
export const countIndexedDocuments = (batch: BulkOperationBatch | undefined): number =>
  (batch ?? []).filter((operation) => Array.isArray(operation)).length;

/**
 * Records the model versions introduced by a stage that wrote `targetVersions` into
 * the index `_meta`, compared to the `source` versions previously stored in `previousMeta`.
 * Per type, we keep the highest count seen across stages, so that a run updating both
 * `mappingVersions` and `docVersions` doesn't count the same model versions twice.
 */
export const addModelVersionsIntroduced = ({
  stats,
  previousMeta,
  source,
  targetVersions,
}: {
  stats: MigrationRunStats;
  previousMeta: IndexMappingMeta | undefined;
  source: 'mappingVersions' | 'docVersions';
  targetVersions: VirtualVersionMap | undefined;
}): void => {
  const previousVersions = previousMeta?.[source];
  // without previously stored versions (e.g. legacy hash-based indices), we can't tell what changed
  if (!previousVersions || !targetVersions) {
    return;
  }

  Object.entries(targetVersions).forEach(([type, targetVersion]) => {
    const target = toModelVersion(targetVersion);
    // types that are not present in the index start at the initial model version (0)
    const previous = previousVersions[type] ? toModelVersion(previousVersions[type]) : 0;
    if (target === undefined || previous === undefined || target <= previous) {
      return;
    }
    stats.modelVersionsPerType[type] = Math.max(
      stats.modelVersionsPerType[type] ?? 0,
      target - previous
    );
  });
};

/**
 * Converts a virtual version (e.g. `10.3.0`) to its model version (e.g. `3`).
 * Versions below the virtual major (pre model versions) map to the initial model version.
 * Returns undefined for unparsable versions, so that metrics never fail a migration.
 */
const toModelVersion = (virtualVersion: string): number | undefined => {
  const semver = Semver.parse(virtualVersion);
  if (!semver) {
    return undefined;
  }
  if (semver.major < modelVersionVirtualMajor) {
    return 0;
  }
  return semver.major === modelVersionVirtualMajor ? semver.minor : undefined;
};
