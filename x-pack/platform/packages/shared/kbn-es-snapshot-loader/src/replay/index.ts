/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReplayConfig, LoadResult } from '../types';
import { extractDataStreamName, getMissingDataStreams, getErrorMessage } from '../utils';
import { getSnapshotMetadata, generateRepoName } from '../repository';
import {
  filterIndicesToRestore,
  restoreIndices,
  waitForRestoredIndicesToBeActive,
} from '../restore/restore';
import { createTimestampPipeline } from './pipeline';
import { copySourceMappings } from './mappings';
import { getDestinationInfo, reindexAllIndices } from './reindex';
import { cleanupSnapshotLoad } from './cleanup';
import { getTimestampBoundsFromData, TEMP_INDEX_PREFIX } from './timestamps';

export { liveSnapshot } from './live';
export {
  TEMP_INDEX_PREFIX,
  getTimestampBoundsFromData,
  getMaxTimestampFromData,
} from './timestamps';
export type { TimestampBounds } from './timestamps';

export async function replaySnapshot(config: ReplayConfig): Promise<LoadResult> {
  const {
    esClient,
    log,
    repository,
    snapshotName,
    patterns,
    concurrency,
    shouldUseInlineScript,
    beforeReindex,
    indexSettings,
  } = config;

  const result: LoadResult = {
    success: false,
    snapshotName: '',
    restoredIndices: [],
    reindexedIndices: [],
    maxTimestamp: '',
    errors: [],
  };

  const repoName = generateRepoName();
  const pipelineName = `snapshot-loader-timestamp-pipeline-${repoName}`;

  try {
    repository.validate();

    log.info('Step 1/4: Registering snapshot repository...');
    await repository.register({ esClient, log, repoName });

    log.info('Step 2/4: Retrieving snapshot metadata...');
    const snapshotInfo = await getSnapshotMetadata({
      esClient,
      log,
      repoName,
      snapshotName,
    });
    result.snapshotName = snapshotInfo.snapshot;

    const indicesToRestore = filterIndicesToRestore(snapshotInfo.indices, patterns);
    log.info(`Found ${indicesToRestore.length} indices matching patterns: ${patterns.join(', ')}`);

    if (indicesToRestore.length === 0) {
      throw new Error(
        `No indices in snapshot match the specified patterns: ${patterns.join(', ')}. ` +
          `Available indices: ${snapshotInfo.indices.slice(0, 10).join(', ')}${
            snapshotInfo.indices.length > 10 ? '...' : ''
          }`
      );
    }

    log.info('Step 3/4: Restoring to temporary indices...');
    const restoredIndices = await restoreIndices({
      esClient,
      log,
      repoName,
      snapshotName: snapshotInfo.snapshot,
      indices: indicesToRestore,
      renamePattern: '(.+)',
      renameReplacement: `${TEMP_INDEX_PREFIX}$1`,
      indexSettings,
    });
    result.restoredIndices = restoredIndices;

    if (indexSettings !== undefined) {
      await waitForRestoredIndicesToBeActive({ esClient, restoredIndices });
    }

    const destinationIndices = [
      ...new Set(indicesToRestore.map((idx) => getDestinationInfo(idx).destIndex)),
    ];

    if (beforeReindex) {
      await beforeReindex({
        esClient,
        log,
        originalIndices: indicesToRestore,
        restoredIndices,
        destinationIndices,
      });
    }

    const { maxTimestamp } = await getTimestampBoundsFromData({
      esClient,
      log,
      tempIndices: restoredIndices,
    });
    if (!maxTimestamp) {
      throw new Error('Failed to derive max timestamp from restored data');
    }
    result.maxTimestamp = maxTimestamp;
    const nowMs = Date.now();

    await createTimestampPipeline({
      esClient,
      log,
      pipelineName,
      anchorTimestamp: maxTimestamp,
      nowMs,
    });

    await copySourceMappings({
      esClient,
      log,
      restoredIndices,
      originalIndices: indicesToRestore,
      maxTimestamp,
    });

    log.info('Step 4/4: Reindexing with timestamp transformation...');
    const reindexedIndices = await reindexAllIndices({
      esClient,
      log,
      restoredIndices,
      originalIndices: indicesToRestore,
      concurrency,
      pipelineName,
      maxTimestamp,
      nowMs,
      shouldUseInlineScript,
    });
    result.reindexedIndices = reindexedIndices;

    const expectedDataStreams = new Set(
      indicesToRestore
        .map((index) => extractDataStreamName(index))
        .filter((name): name is string => name != null)
    );
    const missingDataStreams = await getMissingDataStreams({
      esClient,
      dataStreamNames: expectedDataStreams,
    });

    if (missingDataStreams.length > 0) {
      log.warning(
        `Some expected data streams were not created: ${missingDataStreams.join(', ')}. ` +
          `Replay may have created regular indices instead. ` +
          `Ensure the cluster contains a matching index template with data streams enabled. ` +
          `To check: GET _index_template/*?filter_path=index_templates.name,index_templates.index_template.index_patterns,index_templates.index_template.data_stream`
      );
    }

    result.success = reindexedIndices.length > 0;

    log.info(
      `Replay completed: ${reindexedIndices.length}/${indicesToRestore.length} indices reindexed successfully`
    );
  } catch (error) {
    result.errors.push(getErrorMessage(error));
    log.error(`Snapshot replay failed: ${getErrorMessage(error)}`);
  } finally {
    log.debug('Cleaning up...');
    await cleanupSnapshotLoad({
      esClient,
      log,
      repoName,
      pipelineName,
      restoredIndices: result.restoredIndices,
    });
  }

  return result;
}
