/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';

import type { ConnectorSyncJob } from '../types/connectors';
import { getStreamingSyncJobId } from '../utils/streaming_sync_job';

export const fetchStreamingSyncJob = async (
  client: ElasticsearchClient,
  connectorId: string
): Promise<ConnectorSyncJob | undefined> => {
  try {
    return await client.transport.request<ConnectorSyncJob>({
      method: 'GET',
      path: `/_connector/_sync_job/${encodeURIComponent(getStreamingSyncJobId(connectorId))}`,
    });
  } catch (error) {
    if (error?.meta?.statusCode === 404) {
      return undefined;
    }
    throw error;
  }
};
