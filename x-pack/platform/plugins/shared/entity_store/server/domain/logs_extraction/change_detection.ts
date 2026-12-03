/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { ESQLSearchResponse } from '@kbn/es-types';
import {
  ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD,
  isExcludedFromContentHash,
} from '../../../common/domain/entity_content_hash';
import type { TimestampUpdate } from '../../infra/elasticsearch/ingest';

/**
 * Change detection: the extraction query returns, for every entity of a page, the merged row that would
 * be written. Instead of letting Elasticsearch read, merge and reindex rows whose content did not
 * change, each row is compared with a hash stored on the entity document:
 *   - `contentChanged`: no stored document, no stored hash or a different one. The row is written
 *     with its new hash.
 *   - `unchanged`: same hash and nothing newer than what is stored. Nothing to write.
 *   - `unchangedWithinWindow`: same hash and newer timestamps, but by less than the staleness window.
 *     Nothing to write: the stored `last_seen` may lag by up to the window.
 *   - `timestampOnly`: same hash and timestamps newer by the window or more. Only `@timestamp` and
 *     `entity.lifecycle.last_seen` are updated.
 */

/**
 * How far an unchanged entity's stored `last_seen` may lag behind its row before a timestamp update is sent.
 */
export const STALENESS_MS = 5 * 60_000;

/** Extra query columns carrying the stored values the merge `EVAL` overwrites. Never written. */
export const STORED_TIMESTAMP_COLUMN = 'stored_timestamp';
export const STORED_LAST_SEEN_COLUMN = 'stored_last_seen';
export const CHANGE_DETECTION_STORED_COLUMNS = [STORED_TIMESTAMP_COLUMN, STORED_LAST_SEEN_COLUMN];

const TIMESTAMP_FIELD = '@timestamp';
const LAST_SEEN_FIELD = 'entity.lifecycle.last_seen';
const HASHED_ID_COLUMN = 'entity.hashedId';

const CONTENT_HASH_VERSION = 1;

export type RowChange = 'contentChanged' | 'unchanged' | 'unchangedWithinWindow' | 'timestampOnly';
export type RowChangeCounts = Record<RowChange, number>;
export interface RowChanges {
  rowsToWrite: ESQLSearchResponse;
  timestampUpdates: TimestampUpdate[];
  counts: RowChangeCounts;
}

/**
 * Puts one column value in a stable form, so the same content always hashes the same: nulls inside a
 * multi-value are dropped, a one-item multi-value equals the plain value (ES|QL returns a single value
 * as a scalar), and several values are sorted because the merge can return them in any order.
 */
const canonicalValue = (value: unknown): unknown => {
  if (!Array.isArray(value)) return value;
  const items = value.filter((item) => item !== null);
  if (items.length === 1) return items[0];
  return items.map((item) => JSON.stringify(item)).sort();
};

/**
 * Whether a response column stays out of the hash: the fields excluded from the content hash, the two
 * stored-timestamp columns the query adds, and the stored hash itself
 */
const isVolatileColumn = (name: string): boolean =>
  isExcludedFromContentHash(name) ||
  CHANGE_DETECTION_STORED_COLUMNS.includes(name) ||
  name.startsWith(ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD);

const computeRowHash = (
  hashedColumns: ReadonlyArray<{ name: string; index: number }>,
  row: readonly unknown[]
): string => {
  const entries: Array<[string, unknown]> = [];
  for (const { name, index } of hashedColumns) {
    const value = row[index];
    if (value === null || value === undefined) continue;
    const canonical = canonicalValue(value);
    if (Array.isArray(canonical) && canonical.length === 0) continue;
    entries.push([name, canonical]);
  }
  return createHash('sha256')
    .update(`v${CONTENT_HASH_VERSION}:${JSON.stringify(entries)}`)
    .digest('hex');
};

const toMillis = (value: unknown): number | undefined => {
  if (typeof value !== 'string') return undefined;
  const millis = Date.parse(value);
  return Number.isNaN(millis) ? undefined : millis;
};

/**
 * Classify the rows based on how the content changed.
 * Timestamps only count as "newer" when they move forward: a row built from an older window than what is stored is skipped.
 * Newer by less than `STALENESS_MS` is skipped too.
 */
export const classifyRow = ({
  hash,
  storedHash,
  timestamp,
  lastSeen,
  storedTimestamp,
  storedLastSeen,
}: {
  hash: string;
  storedHash: unknown;
  timestamp: unknown;
  lastSeen: unknown;
  storedTimestamp: unknown;
  storedLastSeen: unknown;
}): RowChange => {
  if (typeof storedHash !== 'string' || storedHash !== hash) return 'contentChanged';

  const newTimestamp = toMillis(timestamp);
  const newLastSeen = toMillis(lastSeen);
  // Without a usable timestamp there is nothing safe to skip: write the row.
  if (newTimestamp === undefined || newLastSeen === undefined) return 'contentChanged';

  const oldTimestamp = toMillis(storedTimestamp);
  const oldLastSeen = toMillis(storedLastSeen);
  const timestampMoves = oldTimestamp === undefined || newTimestamp > oldTimestamp;
  const lastSeenMoves = oldLastSeen === undefined || newLastSeen > oldLastSeen;
  if (!timestampMoves && !lastSeenMoves) return 'unchanged';

  // How stale the stored values are compared with the row; a missing stored value counts as
  // infinitely stale.
  const staleness = Math.max(
    oldTimestamp === undefined ? Infinity : newTimestamp - oldTimestamp,
    oldLastSeen === undefined ? Infinity : newLastSeen - oldLastSeen
  );
  return staleness < STALENESS_MS ? 'unchangedWithinWindow' : 'timestampOnly';
};

/**
 * Compares every row of one extraction page with its stored entity.
 *
 * Only rows whose content changed stay in `rowsToWrite`; rows that only need a newer timestamp come
 * back as `timestampUpdates`, and unchanged rows are in neither.
 */
export const detectRowChanges = ({
  esqlResponse,
}: {
  esqlResponse: ESQLSearchResponse;
}): RowChanges => {
  const { columns, values } = esqlResponse;
  const indexOf = (name: string) => columns.findIndex((column) => column.name === name);
  const idIdx = indexOf(HASHED_ID_COLUMN);
  const timestampIdx = indexOf(TIMESTAMP_FIELD);
  const lastSeenIdx = indexOf(LAST_SEEN_FIELD);
  const storedTimestampIdx = indexOf(STORED_TIMESTAMP_COLUMN);
  const storedLastSeenIdx = indexOf(STORED_LAST_SEEN_COLUMN);
  const storedHashIdx = indexOf(ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD);

  const hashIdx = storedHashIdx === -1 ? columns.length : storedHashIdx;
  const outColumns =
    storedHashIdx === -1
      ? [
          ...columns,
          { name: ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD, type: 'keyword' as const },
        ]
      : columns;

  const counts: RowChangeCounts = {
    contentChanged: 0,
    unchanged: 0,
    unchangedWithinWindow: 0,
    timestampOnly: 0,
  };
  const canCompare = [idIdx, timestampIdx, lastSeenIdx].every((idx) => idx !== -1);
  const hashedColumns = columns
    .map(({ name }, index) => ({ name, index }))
    .filter(({ name }) => !isVolatileColumn(name));

  const rowsToWrite: ESQLSearchResponse['values'] = [];
  const timestampUpdates: TimestampUpdate[] = [];

  for (const row of values) {
    const hash = computeRowHash(hashedColumns, row);
    const change: RowChange = canCompare
      ? classifyRow({
          hash,
          storedHash: storedHashIdx === -1 ? null : row[storedHashIdx],
          timestamp: row[timestampIdx],
          lastSeen: row[lastSeenIdx],
          storedTimestamp: storedTimestampIdx === -1 ? null : row[storedTimestampIdx],
          storedLastSeen: storedLastSeenIdx === -1 ? null : row[storedLastSeenIdx],
        })
      : 'contentChanged';
    counts[change]++;

    if (change === 'timestampOnly') {
      timestampUpdates.push({
        id: row[idIdx] as string,
        timestamp: row[timestampIdx] as string,
        lastSeen: row[lastSeenIdx] as string,
      });
    }
    if (change !== 'contentChanged') continue;

    const outRow = [...row];
    outRow[hashIdx] = hash;
    rowsToWrite.push(outRow as ESQLSearchResponse['values'][number]);
  }

  return {
    rowsToWrite: { ...esqlResponse, columns: outColumns, values: rowsToWrite },
    timestampUpdates,
    counts,
  };
};

export const clearStoredContentHash = (doc: Record<string, unknown>): Record<string, unknown> =>
  doc[ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD] == null
    ? doc
    : { ...doc, [ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD]: null };

export const hasStoredContentHash = (esqlResponse: ESQLSearchResponse): boolean => {
  const index = esqlResponse.columns.findIndex(
    ({ name }) => name === ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD
  );
  return index !== -1 && esqlResponse.values.some((row) => row[index] != null);
};
