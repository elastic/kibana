/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RestoreConfig, LoadResult } from '../types';
import { getErrorMessage } from '../utils';
import { getSnapshotMetadata, deleteRepository, generateRepoName } from '../repository';
import {
  filterIndicesToRestore,
  resolveRestoreTargets,
  restoreIndices,
  waitForRestoredIndicesToBeActive,
} from './restore';

export async function restoreSnapshot(config: RestoreConfig): Promise<LoadResult> {
  const {
    esClient,
    log,
    repository,
    snapshotName,
    indices,
    renamePattern,
    renameReplacement,
    allowNoMatches,
    indexSettings,
  } = config;

  const result: LoadResult = {
    success: false,
    snapshotName: '',
    restoredIndices: [],
    errors: [],
  };

  const repoName = generateRepoName();

  try {
    repository.validate();

    log.info('Step 1/3: Registering snapshot repository...');
    await repository.register({ esClient, log, repoName });

    log.info('Step 2/3: Retrieving snapshot metadata...');
    const snapshotInfo = await getSnapshotMetadata({
      esClient,
      log,
      repoName,
      snapshotName,
    });
    result.snapshotName = snapshotInfo.snapshot;

    const indicesToRestore = indices
      ? filterIndicesToRestore(snapshotInfo.indices, indices)
      : snapshotInfo.indices;

    log.info(`Found ${indicesToRestore.length} indices to restore`);

    if (indicesToRestore.length === 0) {
      if (allowNoMatches) {
        log.warning(
          `No indices in snapshot match the specified patterns: ${indices?.join(', ')}. ` +
            `Nothing to restore.`
        );
        result.success = true;
        return result;
      }
      throw new Error(
        `No indices in snapshot match the specified patterns: ${indices?.join(', ')}. ` +
          `Available indices: ${snapshotInfo.indices.slice(0, 10).join(', ')}${
            snapshotInfo.indices.length > 10 ? '...' : ''
          }`
      );
    }

    // Rename applies to whatever names are sent. Callers that rename pass backing
    // index names so the result is a standalone index. Keep that behavior.
    const hasRename = Boolean(renamePattern && renameReplacement);
    const restoreTargets = hasRename
      ? { targets: indicesToRestore, dataStreams: [], partialDataStreams: [] }
      : resolveRestoreTargets({
          snapshotIndices: snapshotInfo.indices,
          dataStreams: snapshotInfo.dataStreams,
          featureStateIndices: snapshotInfo.featureStateIndices,
          selectedIndices: indicesToRestore,
        });

    if (restoreTargets.dataStreams.length > 0) {
      log.info(
        `Restoring ${restoreTargets.dataStreams.length} data streams: ${restoreTargets.dataStreams.join(', ')}`
      );
    }
    if (restoreTargets.partialDataStreams.length > 0) {
      log.warning(
        `These data streams will be restored as standalone backing indices because only some of their backing indices were selected: ${restoreTargets.partialDataStreams.join(', ')}. ` +
          `Select the data stream name, or every backing index, to recreate the data stream.`
      );
    }

    log.info('Step 3/3: Restoring indices...');
    const restoredIndices = await restoreIndices({
      esClient,
      log,
      repoName,
      snapshotName: snapshotInfo.snapshot,
      indices: restoreTargets.targets,
      renamePattern,
      renameReplacement,
      indexSettings,
    });
    result.restoredIndices = restoredIndices;

    if (indexSettings !== undefined) {
      await waitForRestoredIndicesToBeActive({ esClient, restoredIndices });
    }

    result.success = true;
    log.info(`Restore completed: ${restoredIndices.length} indices restored successfully`);
  } catch (error) {
    result.errors.push(getErrorMessage(error));
    log.error(`Snapshot restore failed: ${getErrorMessage(error)}`);
  } finally {
    log.debug('Cleaning up...');
    await deleteRepository({ esClient, log, repoName });
  }

  return result;
}
