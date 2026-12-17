/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSyncJob, StreamingSyncJobFields } from '../types/connectors';
import { SyncJobType } from '../types/connectors';

export const STREAMING_SYNC_JOB_ID_SUFFIX = '-streaming';
export const STREAMING_ENABLED_FIELD = 'streaming_enabled';

export const getStreamingSyncJobId = (connectorId: string): string =>
  `${connectorId}${STREAMING_SYNC_JOB_ID_SUFFIX}`;

export const isStreamingSyncJob = (
  syncJob: Partial<Pick<ConnectorSyncJob, 'id' | 'job_type'>>
): boolean =>
  syncJob.job_type === SyncJobType.STREAMING ||
  (typeof syncJob.id === 'string' && syncJob.id.endsWith(STREAMING_SYNC_JOB_ID_SUFFIX));

export interface StreamingSyncJobStats {
  deadLetterCount?: number;
  health?: string;
  lagSeconds?: number;
  rejectedDocumentCount?: number;
  restartCount?: number;
}

const firstNumber = (...values: unknown[]): number | undefined =>
  values.find((value): value is number => typeof value === 'number' && Number.isFinite(value));

const firstString = (...values: unknown[]): string | undefined =>
  values.find((value): value is string => typeof value === 'string' && value.length > 0);

export const getStreamingSyncJobStats = (
  syncJob: Pick<ConnectorSyncJob, 'metadata'> & StreamingSyncJobFields
): StreamingSyncJobStats => {
  const metadata = syncJob.metadata ?? {};
  return {
    deadLetterCount: firstNumber(syncJob.dead_letter_document_count, metadata.dead_letter_count),
    health: firstString(syncJob.sync_health?.status, metadata.health),
    lagSeconds: firstNumber(syncJob.sync_health?.lag_seconds, metadata.lag_seconds),
    rejectedDocumentCount: firstNumber(
      syncJob.sync_health?.rejected_document_count,
      syncJob.rejected_document_count,
      metadata.rejected_document_count
    ),
    restartCount: firstNumber(syncJob.restart?.count, metadata.restart_count),
  };
};
