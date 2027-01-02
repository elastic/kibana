/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient, ScoutWorkerFixtures } from '@kbn/scout';
import { MONITORING_ARCHIVES } from './constants';

type MonitoringArchive = (typeof MONITORING_ARCHIVES)[keyof typeof MONITORING_ARCHIVES];

/** Loads a monitoring archive and moves its documents to the given timestamp, so they are in the collection window. */
export const loadMonitoringArchive = async (
  { esArchiver, esClient }: Pick<ScoutWorkerFixtures, 'esArchiver' | 'esClient'>,
  { path, from, to }: MonitoringArchive,
  timestamp: string
): Promise<void> => {
  await esArchiver.loadIfNeeded(path, { batchSize: 300, concurrency: 1 });
  await esClient.updateByQuery({
    index: '.monitoring-*',
    refresh: true,
    query: {
      range: {
        timestamp: {
          format: 'epoch_millis',
          gte: new Date(from).getTime(),
          lte: new Date(to).getTime(),
        },
      },
    },
    script: {
      source: 'ctx._source.timestamp = params.timestamp',
      lang: 'painless',
      params: { timestamp },
    },
  });
};

/** Deletes the indices of every monitoring archive these tests load. */
export const deleteMonitoringArchives = async (esClient: EsClient): Promise<void> => {
  const indices = Object.values(MONITORING_ARCHIVES).flatMap((archive) => [...archive.indices]);
  await esClient.indices.delete({ index: indices, ignore_unavailable: true });
};
