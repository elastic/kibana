/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The entry types that an item that applies to ES|QL output columns can have: no value lists and no nested entries. */
export const ESQL_OUTPUT_COLUMN_ENTRY_TYPES = ['match', 'match_any', 'wildcard', 'exists'] as const;

export type EsqlOutputColumnEntryType = (typeof ESQL_OUTPUT_COLUMN_ENTRY_TYPES)[number];

const ENTRY_TYPES: ReadonlySet<string> = new Set(ESQL_OUTPUT_COLUMN_ENTRY_TYPES);

export const isEsqlOutputColumnEntryType = (type: unknown): type is EsqlOutputColumnEntryType =>
  typeof type === 'string' && ENTRY_TYPES.has(type);
