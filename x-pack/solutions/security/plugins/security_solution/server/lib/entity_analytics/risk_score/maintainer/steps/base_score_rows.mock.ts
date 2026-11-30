/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Rows of the base scoring query with the entity store joined.
 *
 * The layout is written out here on purpose, not derived from the production column list, so a
 * moved, renamed or added column makes the tests fail.
 */
export const SCORE_COLUMNS = ['alert_count', 'scores', 'risk_inputs'] as const;

export const STORE_COLUMNS = [
  '@timestamp',
  'asset.criticality',
  'entity.attributes.watchlists',
] as const;

export const JOINED_ROW_COLUMNS = [...SCORE_COLUMNS, 'entity.id', ...STORE_COLUMNS] as const;

export const RISK_INPUT =
  '{"risk_score":"50","time":"2026-01-01T00:00:00.000Z","id":"a","rule_name":"rule"}';

const STORE_DOCUMENT_TIMESTAMP = '2026-01-01T00:00:00.000Z';

interface StoreCells {
  criticality?: unknown;
  watchlists?: unknown;
}

/** A row with every store cell given as is; an omitted cell is null, as the join reports it. */
export const joinedRow = (
  entityId: string,
  cells: StoreCells & { documentTimestamp?: unknown } = {}
): unknown[] => [
  1,
  0.5,
  RISK_INPUT,
  entityId,
  cells.documentTimestamp ?? null,
  cells.criticality ?? null,
  cells.watchlists ?? null,
];

/** The row of an entity the join found in the store. */
export const inStoreRow = (entityId: string, cells: StoreCells = {}): unknown[] =>
  joinedRow(entityId, { ...cells, documentTimestamp: STORE_DOCUMENT_TIMESTAMP });

/** The row of an entity the join did not find: every store column is null. */
export const notInStoreRow = (entityId: string): unknown[] => joinedRow(entityId);
