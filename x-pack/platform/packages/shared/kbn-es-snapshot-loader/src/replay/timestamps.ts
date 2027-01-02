/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { ToolingLog } from '@kbn/tooling-log';

export const TEMP_INDEX_PREFIX = 'snapshot-loader-temp-';

export interface TimestampBounds {
  minTimestamp: string;
  maxTimestamp: string;
}

interface EsqlResponse {
  columns: Array<{ name: string; type: string }>;
  values: unknown[][];
}

function esqlValue(
  columns: Array<{ name: string }>,
  row: unknown[],
  name: string,
  fallbackIndex: number
): unknown {
  const index = columns.findIndex((column) => column.name === name);
  return row[index === -1 ? fallbackIndex : index];
}

/** Reads the oldest and newest `@timestamp` across the restored indices. */
export async function getTimestampBoundsFromData({
  esClient,
  log,
  tempIndices,
}: {
  esClient: Client;
  log: ToolingLog;
  tempIndices: string[];
}): Promise<TimestampBounds> {
  const indexPattern = tempIndices.join(',');
  const query = `FROM ${indexPattern}
| STATS min_ts = MIN(\`@timestamp\`), max_ts = MAX(\`@timestamp\`)
| KEEP min_ts, max_ts`;

  log.debug(`Querying timestamp bounds from restored indices: ${indexPattern}`);

  const response = (await esClient.esql.query({ query })) as unknown as EsqlResponse;
  const row = response.values?.[0];
  const minValue = row ? esqlValue(response.columns ?? [], row, 'min_ts', 0) : null;
  const maxValue = row ? esqlValue(response.columns ?? [], row, 'max_ts', 1) : null;

  if (minValue == null || maxValue == null) {
    throw new Error(
      `No @timestamp found in restored indices. ` +
        `Ensure the data contains documents with a valid @timestamp field.`
    );
  }

  const bounds = { minTimestamp: String(minValue), maxTimestamp: String(maxValue) };
  log.info(`Derived timestamp bounds from data: ${bounds.minTimestamp} to ${bounds.maxTimestamp}`);
  return bounds;
}

export async function getMaxTimestampFromData({
  esClient,
  log,
  tempIndices,
}: {
  esClient: Client;
  log: ToolingLog;
  tempIndices: string[];
}): Promise<string> {
  const { maxTimestamp } = await getTimestampBoundsFromData({ esClient, log, tempIndices });
  return maxTimestamp;
}
