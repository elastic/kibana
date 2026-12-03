/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { chunk } from 'lodash';
import { isAbortError } from '../../../utils/with_deadline';

const DELETE_CHUNK_SIZE = 50;

interface Dependencies {
  esClient: ElasticsearchClient;
  logger: Logger;
  signal: AbortSignal;
  indices: readonly string[];
  kind: 'aged-out' | 'empty';
  taskName: string;
}

/** Deletes the SLI indices in chunks, stopping at the abort signal. */
export const deleteSliIndices = async ({
  esClient,
  logger,
  signal,
  indices,
  kind,
  taskName,
}: Dependencies): Promise<void> => {
  for (const names of chunk(indices, DELETE_CHUNK_SIZE)) {
    signal.throwIfAborted();
    try {
      await esClient.indices.delete({ index: names, ignore_unavailable: true }, { signal });
    } catch (error) {
      // Aborting the request does not cancel the deletion on the Elasticsearch side.
      if (isAbortError(error)) {
        logger.warn(
          `${taskName} aborted while deleting [${names.join(', ')}]: these indices may be deleted`
        );
      }
      throw error;
    }
    logger.info(`Deleted ${kind} SLI indices: [${names.join(', ')}]`);
  }
};
