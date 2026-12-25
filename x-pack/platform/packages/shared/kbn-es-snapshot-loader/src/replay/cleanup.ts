/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { ToolingLog } from '@kbn/tooling-log';
import { deleteRepository } from '../repository';
import { deletePipeline } from './pipeline';

/** Deletes temporary restored indices, the timestamp pipeline, and the snapshot repository. */
export async function cleanupSnapshotLoad({
  esClient,
  log,
  repoName,
  pipelineName,
  restoredIndices,
}: {
  esClient: Client;
  log: ToolingLog;
  repoName: string;
  pipelineName: string;
  restoredIndices: string[];
}): Promise<void> {
  for (const index of restoredIndices) {
    try {
      await esClient.indices.delete({ index, ignore_unavailable: true });
    } catch {
      log.debug(`Failed to delete temp index: ${index}`);
    }
  }
  await deletePipeline({ esClient, log, pipelineName });
  await deleteRepository({ esClient, log, repoName });
}
