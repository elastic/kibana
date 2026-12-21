/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataStreamsStart } from '@kbn/core-data-streams-server';
import type { Logger } from '@kbn/core/server';
import { createToken } from '@kbn/core-di';
import type { ActivityEntry, ActivityRecord } from '../../../common/activity';
import { getErrorMessage } from '../errors/get_error_message';
import { ACTIVITY_DATA_STREAM, type ActivityMappings } from './activity_data_stream';

/**
 * How long a flush waits for the write. Until Core's first `initializeClient` succeeds, every flush
 * runs Core's setup, which retries a busy cluster without end; a reconciliation flushes inside its
 * space lock, so an unbounded wait would hold the space.
 */
const FLUSH_TIMEOUT_MS = 10_000;

/**
 * Records what one run decided, for people reading it later. Bound per account scope with the
 * scope's run id: a step injects it, records its decisions, and the run flushes once at its end.
 */
export interface ActivityLog {
  /** Buffers an entry, stamped with the time, the space, the run and its order in the run. */
  record(entry: ActivityRecord): void;
  /**
   * Writes the buffered entries and empties the buffer. Never throws and never waits longer than
   * `FLUSH_TIMEOUT_MS`: the log is best effort, so a failed or slow write is logged and the entries
   * are dropped, and the run, its signals and its generator state are not affected.
   */
  flush(): Promise<void>;
}

export const ActivityLog = createToken<ActivityLog>('nightshiftDetection.ActivityLog');

/**
 * The activity log on the `.nightshift-detection_engine-activity` data stream. Written through
 * Core's data stream client, which runs as kibana_system like `DetectionEngineSystemClient`, because
 * Core installs the stream's template only on the first `initializeClient`.
 */
export class DataStreamActivityLog implements ActivityLog {
  private readonly buffered: ActivityEntry[] = [];
  private sequence = 0;

  constructor(
    private readonly params: {
      spaceId: string;
      runId: string;
      dataStreams: Pick<DataStreamsStart, 'initializeClient'>;
      logger: Logger;
    }
  ) {}

  public record(entry: ActivityRecord): void {
    const { spaceId, runId } = this.params;
    this.buffered.push({
      ...entry,
      '@timestamp': new Date().toISOString(),
      space_id: spaceId,
      run_id: runId,
      sequence: this.sequence++,
    });
  }

  public async flush(): Promise<void> {
    const { spaceId, runId, logger } = this.params;
    const documents = this.buffered.splice(0);
    if (documents.length === 0) {
      return;
    }

    const deadline = performance.now() + FLUSH_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timed_out'>((resolve) => {
      timer = setTimeout(() => resolve('timed_out'), FLUSH_TIMEOUT_MS);
    });
    try {
      // Core's setup takes no abort signal, so a write that loses the race still runs to its end.
      const outcome = await Promise.race([this.write(documents, deadline), timeout]);
      if (outcome === 'timed_out') {
        logger.warn(
          `Gave up storing the ${documents.length} activity entries of run [${runId}] in space [${spaceId}] after ${FLUSH_TIMEOUT_MS}ms`
        );
      }
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Writes the entries; never rejects, so a write abandoned by `flush` fails quietly. A batch whose
   * deadline passed while Core's setup retried is dropped as `timed_out`, so a cluster that recovers
   * is not flooded with the batches of every run that gave up.
   */
  private async write(
    documents: ActivityEntry[],
    deadline: number
  ): Promise<'settled' | 'timed_out'> {
    const { spaceId, runId, dataStreams, logger } = this.params;

    try {
      const client = await dataStreams.initializeClient<ActivityMappings, ActivityEntry>(
        ACTIVITY_DATA_STREAM
      );
      if (performance.now() >= deadline) {
        return 'timed_out';
      }
      // Not refreshed: nothing reads the log within the run, and a refresh per tick costs the cluster.
      const { errors, items } = await client.create({ documents, refresh: false });
      if (errors) {
        const failed = items.flatMap(({ create }) => (create?.error ? [create.error] : []));
        logger.warn(
          `Could not store ${failed.length} of ${documents.length} activity entries of run [${runId}] in space [${spaceId}]: ${failed[0]?.reason}`
        );
      }
    } catch (error) {
      logger.warn(
        `Could not store the ${
          documents.length
        } activity entries of run [${runId}] in space [${spaceId}]: ${getErrorMessage(error)}`
      );
    }

    return 'settled';
  }
}
