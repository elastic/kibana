/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSyncJob } from '../types/connectors';
import { SyncJobType } from '../types/connectors';
import {
  getStreamingSyncJobId,
  getStreamingSyncJobStats,
  isStreamingSyncJob,
} from './streaming_sync_job';

describe('streaming sync job helpers', () => {
  it('builds the id of the streaming job of a connector', () => {
    expect(getStreamingSyncJobId('abc')).toEqual('abc-streaming');
  });

  describe('isStreamingSyncJob', () => {
    it('detects the job by its type', () => {
      expect(isStreamingSyncJob({ id: 'random', job_type: SyncJobType.STREAMING })).toBe(true);
    });

    it('detects the job by its id when it is stored with a released job type', () => {
      expect(isStreamingSyncJob({ id: 'abc-streaming', job_type: SyncJobType.FULL })).toBe(true);
    });

    it('does not match other jobs', () => {
      expect(isStreamingSyncJob({ id: 'abc', job_type: SyncJobType.FULL })).toBe(false);
      expect(isStreamingSyncJob({ id: 'streaming-abc', job_type: SyncJobType.INCREMENTAL })).toBe(
        false
      );
      expect(isStreamingSyncJob({})).toBe(false);
    });
  });

  describe('getStreamingSyncJobStats', () => {
    const job = (fields: Partial<ConnectorSyncJob>) =>
      ({ metadata: {}, ...fields }) as ConnectorSyncJob;

    it('returns nothing for a job without streaming fields', () => {
      expect(getStreamingSyncJobStats(job({}))).toEqual({});
      expect(
        getStreamingSyncJobStats(job({ metadata: undefined as unknown as Record<string, unknown> }))
      ).toEqual({});
    });

    it('reads the fields the service writes on the job', () => {
      expect(
        getStreamingSyncJobStats(
          job({
            dead_letter_document_count: 2,
            restart: { count: 3 },
            sync_health: { lag_seconds: 0, rejected_document_count: 4, status: 'healthy' },
          })
        )
      ).toEqual({
        deadLetterCount: 2,
        health: 'healthy',
        lagSeconds: 0,
        rejectedDocumentCount: 4,
        restartCount: 3,
      });
    });

    it('falls back to metadata', () => {
      expect(
        getStreamingSyncJobStats(
          job({
            metadata: {
              dead_letter_count: 1,
              health: 'degraded',
              lag_seconds: 12.5,
              rejected_document_count: 7,
              restart_count: 2,
            },
          })
        )
      ).toEqual({
        deadLetterCount: 1,
        health: 'degraded',
        lagSeconds: 12.5,
        rejectedDocumentCount: 7,
        restartCount: 2,
      });
    });

    it('ignores values of the wrong type', () => {
      expect(
        getStreamingSyncJobStats(job({ metadata: { health: 5, lag_seconds: 'soon' } }))
      ).toEqual({});
    });
  });
});
