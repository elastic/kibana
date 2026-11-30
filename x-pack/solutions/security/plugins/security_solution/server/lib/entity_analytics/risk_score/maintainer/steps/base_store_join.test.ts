/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BASE_SCORE_ROW_COLUMNS } from '../../calculate_esql_risk_scores';
import { extractModifiersFromEntity } from '../../modifiers/apply_modifiers_from_entities';
import { readBaseStoreJoin } from './base_store_join';
import { parseEsqlBaseScoreRow } from './parse_esql_row';
import {
  JOINED_ROW_COLUMNS,
  RISK_INPUT,
  STORE_COLUMNS,
  inStoreRow,
  joinedRow,
  notInStoreRow,
} from './base_score_rows.mock';

describe('readBaseStoreJoin', () => {
  it('returns an empty map for an empty page', () => {
    expect(readBaseStoreJoin([])).toEqual(new Map());
  });

  it('reads the modifier inputs of an entity that is in the store', () => {
    const entities = readBaseStoreJoin([
      inStoreRow('host:a', { criticality: 'high_impact', watchlists: ['wl-1', 'wl-2'] }),
    ]);

    expect(entities.size).toBe(1);
    const entity = entities.get('host:a');
    expect(entity?.entity?.id).toBe('host:a');
    expect(entity?.entity?.attributes?.watchlists).toStrictEqual(['wl-1', 'wl-2']);
    expect(entity?.asset).toStrictEqual({ criticality: 'high_impact' });
  });

  it('leaves out entities whose store columns are all null, keeping the ones in the store', () => {
    const entities = readBaseStoreJoin([
      inStoreRow('host:in-store'),
      notInStoreRow('host:phantom'),
    ]);

    expect([...entities.keys()]).toStrictEqual(['host:in-store']);
  });

  it('treats a null presence column as not in the store, whatever the other columns hold', () => {
    const entities = readBaseStoreJoin([
      joinedRow('host:a', { criticality: 'high_impact', watchlists: 'wl-1' }),
    ]);

    expect(entities.size).toBe(0);
  });

  it('finds an entity whose only populated store cell is the presence column, with no modifiers', () => {
    const entities = readBaseStoreJoin([inStoreRow('host:a')]);

    const entity = entities.get('host:a');
    expect(entity).toBeDefined();
    expect(entity?.asset).toStrictEqual({ criticality: undefined });
    expect(entity?.entity?.attributes?.watchlists).toStrictEqual([]);
    expect(extractModifiersFromEntity(entity)).toStrictEqual([undefined, []]);
  });

  describe('watchlists', () => {
    it.each([
      ['an array', ['wl-1', 'wl-2'], ['wl-1', 'wl-2']],
      ['a single string', 'wl-1', ['wl-1']],
      ['null', null, []],
      ['an array with non-string members', ['wl-1', 7, null], ['wl-1']],
    ])('reads %s', (_label, watchlists, expected) => {
      const entities = readBaseStoreJoin([inStoreRow('host:a', { watchlists })]);

      expect(entities.get('host:a')?.entity?.attributes?.watchlists).toStrictEqual(expected);
    });
  });

  describe('criticality', () => {
    it.each(['low_impact', 'medium_impact', 'high_impact', 'extreme_impact'])(
      'reads the %s level',
      (criticality) => {
        const entities = readBaseStoreJoin([inStoreRow('host:a', { criticality })]);

        expect(entities.get('host:a')?.asset).toStrictEqual({ criticality });
      }
    );

    it.each([
      ['null', null],
      ['an unknown level', 'catastrophic'],
      ['the deleted sentinel', 'deleted'],
      ['a number', 3],
      ['a multi-valued column', ['high_impact', 'low_impact']],
    ])('reads %s as no criticality', (_label, criticality) => {
      const entities = readBaseStoreJoin([inStoreRow('host:a', { criticality })]);

      expect(entities.get('host:a')?.asset).toStrictEqual({ criticality: undefined });
    });
  });

  describe('row layout', () => {
    it('is the column list of the joined query', () => {
      expect(JOINED_ROW_COLUMNS).toStrictEqual(BASE_SCORE_ROW_COLUMNS);
    });

    it('places each cell of a test row under its column name', () => {
      const row = joinedRow('host:a', {
        documentTimestamp: '2026-01-01T00:00:00.000Z',
        criticality: 'high_impact',
        watchlists: 'wl-1',
      });

      const [presenceColumn, criticalityColumn, watchlistsColumn] = STORE_COLUMNS;
      expect(
        Object.fromEntries(JOINED_ROW_COLUMNS.map((column, index) => [column, row[index]]))
      ).toStrictEqual({
        alert_count: 1,
        scores: 0.5,
        risk_inputs: RISK_INPUT,
        'entity.id': 'host:a',
        [presenceColumn]: '2026-01-01T00:00:00.000Z',
        [criticalityColumn]: 'high_impact',
        [watchlistsColumn]: 'wl-1',
      });
    });

    it('is read by both the score parser and the store reader', () => {
      const row = inStoreRow('host:h1', { criticality: 'extreme_impact', watchlists: ['wl-9'] });

      const parsed = parseEsqlBaseScoreRow('.alerts-security.alerts-default', 1000)(row);
      const entities = readBaseStoreJoin([row]);

      expect(parsed).toMatchObject({ entity_id: 'host:h1', alert_count: 1, score: 0.5 });
      expect(entities.get('host:h1')?.asset).toStrictEqual({ criticality: 'extreme_impact' });
      expect(entities.get('host:h1')?.entity?.attributes?.watchlists).toStrictEqual(['wl-9']);
    });
  });
});
