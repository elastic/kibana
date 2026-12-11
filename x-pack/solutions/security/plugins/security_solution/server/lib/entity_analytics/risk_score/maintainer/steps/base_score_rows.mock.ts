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

export const STORED_BASE_SCORE_COLUMNS = [
  'entity.risk.calculated_level',
  'entity.risk.calculated_score',
  'entity.risk.calculated_score_norm',
] as const;

export const STORED_RESOLUTION_SCORE_COLUMNS = [
  'entity.relationships.resolution.risk.calculated_level',
  'entity.relationships.resolution.risk.calculated_score',
  'entity.relationships.resolution.risk.calculated_score_norm',
] as const;

export const JOINED_ROW_COLUMNS = [
  ...SCORE_COLUMNS,
  'entity.id',
  ...STORE_COLUMNS,
  ...STORED_BASE_SCORE_COLUMNS,
] as const;

export const RESOLUTION_JOINED_ROW_COLUMNS = [
  'alert_count',
  'scores',
  'risk_inputs',
  'contributing_entities_raw',
  'entity.id',
  ...STORE_COLUMNS,
  ...STORED_RESOLUTION_SCORE_COLUMNS,
  'entity.relationships.resolution.resolved_to',
] as const;

const RISK_INPUT =
  '{"risk_score":"50","time":"2026-01-01T00:00:00.000Z","id":"a","rule_name":"rule"}';

const DEFAULT_SOURCES = '1:okta';

const STORE_DOCUMENT_TIMESTAMP = '2026-01-01T00:00:00.000Z';

export interface StoredScoreCells {
  level?: unknown;
  score?: unknown;
  scoreNorm?: unknown;
}

const storedScoreCells = ({ level, score, scoreNorm }: StoredScoreCells = {}): unknown[] => [
  level ?? null,
  score ?? null,
  scoreNorm ?? null,
];

interface RowCells {
  sources?: string | string[];
  criticality?: unknown;
  watchlists?: unknown;
  stored?: StoredScoreCells;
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
  ...storedScoreCells(cells.stored),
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
  stored?: StoredScoreCells;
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
  ...storedScoreCells(cells.stored),
  cells.resolvedTo ?? null,
];
