/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import * as Either from 'fp-ts/Either';
import type { State as V2State } from '../state';
import type { State as ZdtState } from '../zdt/state';
import type { MigratorContext } from '../zdt/context';
import {
  addModelVersionsIntroduced,
  countIndexedDocuments,
  type MigrationRunStats,
} from './migration_run_stats';

const isSuccess = (res: unknown): res is Either.Right<unknown> =>
  Either.isRight(res as Either.Either<unknown, unknown>);

/**
 * Updates the run stats after a step of the v2 state machine completed: `state` is the state
 * whose action produced the response `res`.
 */
export const collectV2MigrationStats = ({
  stats,
  state,
  res,
}: {
  stats: MigrationRunStats;
  state: V2State;
  res: unknown;
}): void => {
  if (!isSuccess(res)) {
    return;
  }

  switch (state.controlState) {
    case 'CREATE_NEW_TARGET':
      stats.indexCreated ||= res.right !== 'index_already_exists';
      break;
    case 'UPDATE_TARGET_MAPPINGS_META':
      // v2 only updates `mappingVersions` when the mappings change, and doesn't store `docVersions`,
      // so the index meta can't tell how many model versions were introduced: we don't count them.
      stats.mappingsUpdated = true;
      break;
    case 'TRANSFORMED_DOCUMENTS_BULK_INDEX':
      stats.documentsMigrated += countIndexedDocuments(
        state.bulkOperationBatches[state.currentBatch]
      );
      break;
  }
};

/**
 * Updates the run stats after a step of the ZDT state machine completed: `state` is the state
 * whose action produced the response `res`.
 */
export const collectZdtMigrationStats = ({
  stats,
  state,
  res,
  context,
}: {
  stats: MigrationRunStats;
  state: ZdtState;
  res: unknown;
  context: MigratorContext;
}): void => {
  if (!isSuccess(res)) {
    return;
  }

  switch (state.controlState) {
    case 'CREATE_TARGET_INDEX':
      stats.indexCreated ||= res.right !== 'index_already_exists';
      break;
    case 'UPDATE_MAPPING_MODEL_VERSIONS':
      stats.mappingsUpdated = true;
      addModelVersionsIntroduced({
        stats,
        previousMeta: state.previousMappings._meta,
        source: 'mappingVersions',
        targetVersions: context.typeVirtualVersions,
      });
      break;
    case 'UPDATE_DOCUMENT_MODEL_VERSIONS':
      addModelVersionsIntroduced({
        stats,
        previousMeta: state.previousMappings._meta,
        source: 'docVersions',
        targetVersions: context.typeVirtualVersions,
      });
      break;
    case 'OUTDATED_DOCUMENTS_SEARCH_BULK_INDEX':
      stats.documentsMigrated += countIndexedDocuments(
        state.bulkOperationBatches[state.currentBatch]
      );
      break;
  }
};
