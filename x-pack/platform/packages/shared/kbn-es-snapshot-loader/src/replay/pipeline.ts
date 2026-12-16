/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { ToolingLog } from '@kbn/tooling-log';

// `now_ms` and `anchor_timestamp` are fixed per run. A per-document clock would shift
// documents unevenly and collide time-series ids.
// new = original + (now - anchor). Replay anchors on the newest timestamp, live on the oldest.
const timestampTransformBody = (doc: string) => `
  if (${doc}.containsKey('@timestamp') && ${doc}['@timestamp'] != null) {
    Instant anchorTime = Instant.parse(params.anchor_timestamp);
    Instant originalTime = Instant.parse(${doc}['@timestamp'].toString());
    long deltaMillis = originalTime.toEpochMilli() - anchorTime.toEpochMilli();
    Instant now = Instant.ofEpochMilli(params.now_ms);
    ${doc}['@timestamp'] = now.plusMillis(deltaMillis).toString();
  }
`;

// Ingest pipeline version: nulls _id so the destination generates a fresh ID,
// avoiding conflicts when reindexing into a regular index that enforces uniqueness.
const TIMESTAMP_TRANSFORM_SCRIPT = `
  ctx._id = null;
  ${timestampTransformBody('ctx')}
`;

// Inline reindex script version: operates on _source only. Data streams
// auto-generate IDs, so _id manipulation is unnecessary (and unsupported).
export const TIMESTAMP_REINDEX_SCRIPT = timestampTransformBody('ctx._source');

/** Shifts `originalMs` so `anchorMs` lands on `nowMs`, preserving the gap between them. */
export function shiftTimestampMs(originalMs: number, anchorMs: number, nowMs: number): number {
  return originalMs + (nowMs - anchorMs);
}

export async function createTimestampPipeline({
  esClient,
  log,
  pipelineName,
  anchorTimestamp,
  nowMs,
}: {
  esClient: Client;
  log: ToolingLog;
  pipelineName: string;
  anchorTimestamp: string;
  nowMs: number;
}): Promise<string> {
  log.debug(
    `Creating timestamp transformation pipeline (anchor: ${anchorTimestamp}, now: ${nowMs})`
  );

  try {
    await esClient.ingest.putPipeline({
      id: pipelineName,
      description:
        'Shifts @timestamp so the anchor instant maps to now, preserving relative timing',
      processors: [
        {
          script: {
            lang: 'painless',
            params: { anchor_timestamp: anchorTimestamp, now_ms: nowMs },
            source: TIMESTAMP_TRANSFORM_SCRIPT,
          },
        },
      ],
    });

    log.debug('Timestamp pipeline created');
    return pipelineName;
  } catch (error) {
    log.error(`Failed to create timestamp transformation pipeline`);
    throw error;
  }
}

export async function deletePipeline({
  esClient,
  log,
  pipelineName,
}: {
  esClient: Client;
  log: ToolingLog;
  pipelineName: string;
}): Promise<void> {
  try {
    await esClient.ingest.deletePipeline({ id: pipelineName });
  } catch (error) {
    log.debug(`Failed to delete pipeline: ${error}`);
  }
}
