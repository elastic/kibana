/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { lazySchema, z } from '@kbn/zod/v4';
import type { ConnectorEventTopicDefinition } from './connector_event_topic';

// Postgres identifiers are at most 63 bytes.
export const SUPABASE_IDENTIFIER_MAX = 63;

const RowSchema = lazySchema(() =>
  z
    .looseObject({})
    .describe('The row as JSON, keyed by column name. Column values keep their Postgres JSON form.')
);

const rowChangeSchema = <T extends 'INSERT' | 'UPDATE' | 'DELETE'>(type: T) =>
  lazySchema(() =>
    z.object({
      type: z.literal(type).describe('The database operation that fired the webhook.'),
      schema: z
        .string()
        .max(SUPABASE_IDENTIFIER_MAX)
        .describe('Postgres schema of the changed table, e.g. "public".'),
      table: z.string().max(SUPABASE_IDENTIFIER_MAX).describe('Name of the changed table.'),
      record: (type === 'DELETE' ? RowSchema.nullable() : RowSchema).describe(
        type === 'DELETE' ? 'Always null for a delete.' : 'The row after the change.'
      ),
      old_record: (type === 'INSERT' ? RowSchema.nullable() : RowSchema).describe(
        type === 'INSERT' ? 'Always null for an insert.' : 'The row before the change.'
      ),
    })
  );

export const supabaseRowInserted = {
  name: 'supabase.row_inserted',
  eventSchema: rowChangeSchema('INSERT'),
} as const satisfies ConnectorEventTopicDefinition;

export const supabaseRowUpdated = {
  name: 'supabase.row_updated',
  eventSchema: rowChangeSchema('UPDATE'),
} as const satisfies ConnectorEventTopicDefinition;

export const supabaseRowDeleted = {
  name: 'supabase.row_deleted',
  eventSchema: rowChangeSchema('DELETE'),
} as const satisfies ConnectorEventTopicDefinition;
