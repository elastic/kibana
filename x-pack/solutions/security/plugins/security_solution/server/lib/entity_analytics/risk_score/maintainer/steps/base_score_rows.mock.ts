/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// The layout is literal, not derived from the production column list,
// so a moved or renamed column fails the tests.
export const SCORE_COLUMNS = [
  'alert_count',
  'scores',
  'risk_inputs',
  'source_alert_counts',
] as const;

export const STORE_COLUMNS = [
  '@timestamp',
  'asset.criticality',
  'entity.attributes.watchlists',
] as const;

export const JOINED_ROW_COLUMNS = [...SCORE_COLUMNS, 'entity.id', ...STORE_COLUMNS] as const;

export const RESOLUTION_JOINED_ROW_COLUMNS = [
  'alert_count',
  'scores',
  'risk_inputs',
  'contributing_entities_raw',
  'entity.id',
  ...STORE_COLUMNS,
  'entity.relationships.resolution.resolved_to',
] as const;

const RISK_INPUT =
  '{"risk_score":"50","time":"2026-01-01T00:00:00.000Z","id":"a","rule_name":"rule"}';

const DEFAULT_SOURCES = '1:okta';

const STORE_DOCUMENT_TIMESTAMP = '2026-01-01T00:00:00.000Z';

interface RowCells {
  sources?: string | string[];
  criticality?: unknown;
  watchlists?: unknown;
}

export const joinedRow = (
  entityId: string,
  cells: RowCells & { documentTimestamp?: unknown } = {}
): unknown[] => [
  1,
  0.5,
  RISK_INPUT,
  cells.sources ?? DEFAULT_SOURCES,
  entityId,
  cells.documentTimestamp ?? null,
  cells.criticality ?? null,
  cells.watchlists ?? null,
];

export const inStoreRow = (entityId: string, cells: RowCells = {}): unknown[] =>
  joinedRow(entityId, { ...cells, documentTimestamp: STORE_DOCUMENT_TIMESTAMP });

export const notInStoreRow = (entityId: string, cells: Pick<RowCells, 'sources'> = {}): unknown[] =>
  joinedRow(entityId, cells);

interface TargetCells {
  aliasId?: string;
  inStore?: boolean;
  criticality?: unknown;
  resolvedTo?: unknown;
}

export const targetRow = (
  targetId: string,
  { aliasId = 'alias', inStore = true, ...cells }: TargetCells = {}
): unknown[] => [
  1,
  0.5,
  RISK_INPUT,
  `${aliasId}|entity.relationships.resolution.resolved_to`,
  targetId,
  inStore ? STORE_DOCUMENT_TIMESTAMP : null,
  cells.criticality ?? null,
  null,
  cells.resolvedTo ?? null,
];
