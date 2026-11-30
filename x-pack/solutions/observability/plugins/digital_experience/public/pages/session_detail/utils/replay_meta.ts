/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReplayRecordingMeta } from '@kbn/session-replay-player';

/**
 * The bounds of a replay before any of it has loaded, taken from the session's first and last
 * event: close to the recording, which starts and ends with the session's activity. The player
 * replaces them with the times of the events it receives. Undefined when either time does not
 * parse, which leaves the player to size the recording as it loads.
 */
export const toReplayMeta = (
  startTime: string,
  endTime: string
): ReplayRecordingMeta | undefined => {
  const startTimestamp = Date.parse(startTime);
  const endTimestamp = Date.parse(endTime);
  return Number.isFinite(startTimestamp) && Number.isFinite(endTimestamp)
    ? { startTimestamp, endTimestamp }
    : undefined;
};
