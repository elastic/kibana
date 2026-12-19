/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { schema, type TypeOf } from '@kbn/config-schema';
import { SESSIONS_MAX_ID_LENGTH } from '../../../common/sessions';
import { stringOrNull, stringsOf } from '../../lib/helpers/values';
import type { EsqlRow } from './summary_documents';
import { SESSION_IDS_COLUMN } from './summary_queries';

// The task's checkpoint is the window start. Freeze the count too: it sets the hash ranges.
export const pendingWindowSchema = schema.object({
  to: schema.number(),
  changed: schema.number({ min: 1 }),
  nextIdHash: schema.string({
    validate: (value) => (/^[0-9a-f]{64}$/.test(value) ? undefined : 'Expected a SHA-256 digest'),
  }),
  bucketDigits: schema.number({ min: 0 }),
  batchSize: schema.number({ min: 1 }),
  bucketCounts: schema.maybe(schema.recordOf(schema.string(), schema.number())),
});

export type PendingWindow = TypeOf<typeof pendingWindowSchema>;

export const hashSessionId = (id: string): string => createHash('sha256').update(id).digest('hex');

/** ES|QL orders neither the buckets nor VALUES; a numeric offset would skip IDs after a deletion. */
export const orderedSessionIds = (rows: EsqlRow[], nextIdHash?: string): string[] => {
  const groups = rows.map((row) => ({
    bucket: stringOrNull(row.bucket) ?? '',
    // The detail route refuses longer IDs.
    ids: stringsOf(row[SESSION_IDS_COLUMN]).filter(
      ({ length }) => length <= SESSIONS_MAX_ID_LENGTH
    ),
  }));
  groups.sort((a, b) => (a.bucket < b.bucket ? -1 : a.bucket > b.bucket ? 1 : 0));
  let start = 0;
  const ordered: string[] = [];
  for (const { bucket, ids } of groups) {
    ids.sort();
    // Hash only the matching bucket. If the ID disappeared, replay this range.
    if (nextIdHash?.startsWith(bucket)) {
      const offset = ids.findIndex((id) => hashSessionId(id) === nextIdHash);
      if (offset >= 0) {
        start = ordered.length + offset;
      }
    }
    for (const id of ids) {
      ordered.push(id);
    }
  }
  return start === 0 ? ordered : ordered.slice(start);
};
