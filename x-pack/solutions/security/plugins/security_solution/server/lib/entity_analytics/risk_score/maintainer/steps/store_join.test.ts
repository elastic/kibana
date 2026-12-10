/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  BASE_SCORE_ROW_COLUMNS,
  RESOLUTION_SCORE_ROW_COLUMNS,
} from '../../calculate_esql_risk_scores';
import { extractModifiersFromEntity } from '../../modifiers/apply_modifiers_from_entities';
import { readStoreJoin } from './store_join';
import { parseEsqlBaseScoreRow } from './parse_esql_row';
import { JOINED_ROW_COLUMNS, inStoreRow, joinedRow, targetRow } from './base_score_rows.mock';

describe('readStoreJoin', () => {
  const readBaseStoreJoin = (rows: unknown[][]) => readStoreJoin(rows, BASE_SCORE_ROW_COLUMNS);

  it('reads the criticality and the watchlist array of an entity in the store', () => {
    const entities = readBaseStoreJoin([
      inStoreRow('host:a', { criticality: 'high_impact', watchlists: ['wl-1', 'wl-2'] }),
    ]);

    expect(entities.size).toBe(1);
    const entity = entities.get('host:a');
    expect(entity?.entity?.id).toBe('host:a');
    expect(entity?.entity?.attributes?.watchlists).toStrictEqual(['wl-1', 'wl-2']);
    expect(entity?.asset).toStrictEqual({ criticality: 'high_impact' });
  });

  it('leaves out an entity with a null presence column and keeps the one beside it that is in the store', () => {
    const entities = readBaseStoreJoin([
      inStoreRow('host:in-store'),
      joinedRow('host:phantom', { criticality: 'high_impact', watchlists: 'wl-1' }),
    ]);

    expect([...entities.keys()]).toStrictEqual(['host:in-store']);
  });

  it('finds a document whose only populated store cell is the presence column, with no modifiers', () => {
    const entities = readBaseStoreJoin([inStoreRow('host:a')]);

    const entity = entities.get('host:a');
    expect(entity).toBeDefined();
    expect(entity?.asset).toStrictEqual({ criticality: undefined });
    expect(entity?.entity?.attributes?.watchlists).toStrictEqual([]);
    expect(extractModifiersFromEntity(entity)).toStrictEqual([undefined, []]);
  });

  it('reads a single string watchlist as an array', () => {
    const entities = readBaseStoreJoin([inStoreRow('host:a', { watchlists: 'wl-1' })]);

    expect(entities.get('host:a')?.entity?.attributes?.watchlists).toStrictEqual(['wl-1']);
  });

  it('reads an unknown criticality level and a multi-valued criticality column as no criticality', () => {
    const entities = readBaseStoreJoin([
      inStoreRow('host:unknown', { criticality: 'catastrophic' }),
      inStoreRow('host:multi', { criticality: ['high_impact', 'low_impact'] }),
    ]);

    expect(entities.get('host:unknown')?.asset).toStrictEqual({ criticality: undefined });
    expect(entities.get('host:multi')?.asset).toStrictEqual({ criticality: undefined });
  });

  it('is the column list of the joined query', () => {
    expect(JOINED_ROW_COLUMNS).toStrictEqual(BASE_SCORE_ROW_COLUMNS);
  });

  it('is read by both the score parser and the store reader', () => {
    const row = inStoreRow('host:h1', {
      sources: ['2:okta', '1:azure'],
      criticality: 'extreme_impact',
      watchlists: ['wl-9'],
    });

    const parsed = parseEsqlBaseScoreRow('.alerts-security.alerts-default', 1000)(row);
    const entities = readBaseStoreJoin([row]);

    expect(parsed).toMatchObject({
      entity_id: 'host:h1',
      alert_count: 1,
      score: 0.5,
      source_alert_counts: [
        { source: 'okta', alerts: 2 },
        { source: 'azure', alerts: 1 },
      ],
    });
    expect(entities.get('host:h1')?.asset).toStrictEqual({ criticality: 'extreme_impact' });
    expect(entities.get('host:h1')?.entity?.attributes?.watchlists).toStrictEqual(['wl-9']);
  });

  it('reads resolved_to from the resolution columns', () => {
    const entities = readStoreJoin(
      [targetRow('host:t', { resolvedTo: 'host:root' })],
      RESOLUTION_SCORE_ROW_COLUMNS
    );

    expect(entities.get('host:t')?.entity?.relationships?.resolution?.resolved_to).toBe(
      'host:root'
    );
  });

  it('reads the resolution score a target holds from the resolution columns', () => {
    const entities = readStoreJoin(
      [targetRow('host:t', { stored: { level: 'Low', score: 10, scoreNorm: 5 } })],
      RESOLUTION_SCORE_ROW_COLUMNS
    );

    expect(entities.get('host:t')?.entity?.relationships?.resolution?.risk).toStrictEqual({
      calculated_level: 'Low',
      calculated_score: 10,
      calculated_score_norm: 5,
    });
  });
});
