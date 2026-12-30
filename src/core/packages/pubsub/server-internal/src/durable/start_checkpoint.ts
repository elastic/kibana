/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { attempt, realClock, type Clock } from '@kbn/core-base-server-internal';
import type { Logger } from '@kbn/logging';
import { retryDelayFor } from '../delivery/retry';
import type { EventsIO } from './io';

export interface ReadStartCheckpointParams {
  readonly io: Pick<EventsIO, 'readCheckpoint'>;
  readonly logger: Logger;
  /** Aborted when Kibana stops: the read rejects instead of retrying. */
  readonly signal: AbortSignal;
  readonly clock?: Clock;
}

/**
 * Reads the checkpoint every consumer of the node starts at, retrying with growing delays until a
 * read succeeds. Events published after it, even before every plugin started, get delivered.
 */
export const readStartCheckpoint = async (
  { io, logger, signal, clock = realClock }: ReadStartCheckpointParams,
  failures = 0
): Promise<number> => {
  const result = await attempt(() => io.readCheckpoint(), clock.now);
  signal.throwIfAborted();
  const answer = result.ok
    ? result.value
    : { type: 'thrown' as const, message: result.error.message };
  if (answer.type === 'checkpoint') {
    return answer.checkpoint;
  }

  const attempts = failures + 1;
  const delay = retryDelayFor(attempts);
  // A thrown read is a bug, not an Elasticsearch failure.
  logger[answer.type === 'thrown' ? 'error' : 'warn'](
    `Failed to read the global checkpoint to start delivery at: ${answer.message}. Attempt ${attempts}, next in ${
      delay / 1000
    }s.`
  );
  await clock.sleep(delay, signal);
  return readStartCheckpoint({ io, logger, signal, clock }, attempts);
};
