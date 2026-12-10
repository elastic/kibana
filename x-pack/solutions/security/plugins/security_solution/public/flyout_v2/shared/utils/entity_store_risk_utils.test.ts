/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EntityType } from '../../../../common/entity_analytics/types';
import { RiskSeverity } from '../../../../common/search_strategy';
import type { EntityStoreRecord } from '../hooks/use_entity_from_store';
import {
  buildEntitySummaryStalenessEntitySnapshot,
  buildRiskScoreStateFromEntityRecord,
  getHeaderRiskLevel,
  getResolutionRiskFromEntityRecord,
  getRiskFromEntityRecord,
} from './entity_store_risk_utils';

const recordWithBothScores = {
  entity: {
    risk: { calculated_level: RiskSeverity.Low, calculated_score_norm: 12 },
    relationships: {
      resolution: {
        risk: { calculated_level: RiskSeverity.Critical, calculated_score_norm: 91 },
      },
    },
  },
} as EntityStoreRecord;

describe('getHeaderRiskLevel', () => {
  it('uses the individual level when the preferResolutionRisk=false', () => {
    expect(getHeaderRiskLevel(recordWithBothScores, false)).toBe(RiskSeverity.Low);
  });

  it('uses the resolution-group level when preferResolutionRisk=true and a group score exists', () => {
    expect(getHeaderRiskLevel(recordWithBothScores, true)).toBe(RiskSeverity.Critical);
  });

  it('keeps the individual level when preferResolutionRisk=true but the record has no resolution score', () => {
    const record = {
      entity: { risk: { calculated_level: RiskSeverity.High, calculated_score_norm: 70 } },
    } as EntityStoreRecord;

    expect(getResolutionRiskFromEntityRecord(record)).toBeNull();
    expect(getHeaderRiskLevel(record, true)).toBe(RiskSeverity.High);
  });

  it('returns undefined when there is no entity record', () => {
    expect(getHeaderRiskLevel(undefined, true)).toBeUndefined();
  });
});

describe('buildEntitySummaryStalenessEntitySnapshot', () => {
  it('snapshots the individual risk score by default', () => {
    expect(buildEntitySummaryStalenessEntitySnapshot(recordWithBothScores)).toEqual({
      riskScoreNorm: 12,
    });
  });

  it('snapshots the resolution-group risk score when useResolutionRisk is set', () => {
    expect(
      buildEntitySummaryStalenessEntitySnapshot(recordWithBothScores, {
        useResolutionRisk: true,
      })
    ).toEqual({ riskScoreNorm: 91 });
  });

  it('snapshots null when useResolutionRisk is set but the record has no resolution score', () => {
    const record = {
      entity: { risk: { calculated_level: RiskSeverity.High, calculated_score_norm: 70 } },
    } as EntityStoreRecord;

    expect(buildEntitySummaryStalenessEntitySnapshot(record, { useResolutionRisk: true })).toEqual({
      riskScoreNorm: null,
    });
  });

  it('snapshots null when there is no entity record', () => {
    expect(buildEntitySummaryStalenessEntitySnapshot(null)).toEqual({ riskScoreNorm: null });
  });
});

describe('getRiskFromEntityRecord', () => {
  const risk = {
    calculated_level: RiskSeverity.Moderate,
    calculated_score: 150,
    calculated_score_norm: 55,
  };

  it('prefers the generic entity.risk over the type-specific risk', () => {
    const record = {
      entity: { risk },
      host: { name: 'h', risk: { calculated_level: RiskSeverity.Low, calculated_score_norm: 1 } },
    } as EntityStoreRecord;

    expect(getRiskFromEntityRecord(record)).toEqual(risk);
  });

  it.each(['host', 'user', 'service'] as const)(
    'falls back to %s.risk when entity.risk is absent',
    (type) => {
      const record = { entity: {}, [type]: { name: 'n', risk } } as unknown as EntityStoreRecord;

      expect(getRiskFromEntityRecord(record)).toEqual(risk);
    }
  );

  it.each(['host', 'user', 'service'] as const)(
    'returns null when %s has no risk and entity.risk is absent',
    (type) => {
      const record = { [type]: { name: 'n' } } as unknown as EntityStoreRecord;

      expect(getRiskFromEntityRecord(record)).toBeNull();
    }
  );

  it('returns null for a record with no entity or type-specific fields', () => {
    expect(getRiskFromEntityRecord({} as EntityStoreRecord)).toBeNull();
  });
});

describe('getResolutionRiskFromEntityRecord', () => {
  it('returns null when the resolution score is not a number', () => {
    const record = {
      entity: {
        relationships: { resolution: { risk: { calculated_level: RiskSeverity.High } } },
      },
    } as EntityStoreRecord;

    expect(getResolutionRiskFromEntityRecord(record)).toBeNull();
  });

  it('accepts a resolution score of 0', () => {
    const record = {
      entity: {
        relationships: {
          resolution: {
            risk: {
              calculated_level: RiskSeverity.Unknown,
              calculated_score: 0,
              calculated_score_norm: 0,
            },
          },
        },
      },
    } as EntityStoreRecord;

    expect(getResolutionRiskFromEntityRecord(record)).toEqual({
      calculated_level: RiskSeverity.Unknown,
      calculated_score: 0,
      calculated_score_norm: 0,
    });
  });
});

describe('getHeaderRiskLevel (no risk)', () => {
  it('returns "Unknown" when the record carries no risk at all', () => {
    expect(getHeaderRiskLevel({ host: { name: 'h' } } as EntityStoreRecord, false)).toBe(
      RiskSeverity.Unknown
    );
  });
});

describe('buildRiskScoreStateFromEntityRecord', () => {
  const options = { refetch: jest.fn(), isLoading: false, error: undefined };

  it.each([
    [EntityType.host, 'host.name'],
    [EntityType.user, 'user.name'],
    [EntityType.service, 'service.name'],
  ] as const)('builds %s risk stats keyed on %s', (entityType, idField) => {
    const record = {
      '@timestamp': '2026-01-01T00:00:00.000Z',
      [entityType]: {
        name: 'entity-name',
        risk: {
          calculated_level: RiskSeverity.High,
          calculated_score: 200,
          calculated_score_norm: 80,
        },
      },
    } as unknown as EntityStoreRecord;

    const state = buildRiskScoreStateFromEntityRecord(entityType, record, options);
    const item = state.data?.[0] as unknown as Record<string, { name: string; risk: object }>;

    expect(item['@timestamp']).toBe('2026-01-01T00:00:00.000Z');
    expect(item[entityType].name).toBe('entity-name');
    expect(item[entityType].risk).toEqual(
      expect.objectContaining({
        '@timestamp': '2026-01-01T00:00:00.000Z',
        id_field: idField,
        id_value: 'entity-name',
        calculated_level: RiskSeverity.High,
        calculated_score: 200,
        calculated_score_norm: 80,
        category_2_score: undefined,
      })
    );
    expect(item[entityType].risk).not.toHaveProperty('modifiers');
    expect(state).toEqual(
      expect.objectContaining({
        totalCount: 1,
        isAuthorized: true,
        hasEngineBeenInstalled: true,
        loading: false,
        isInspected: false,
        refetch: options.refetch,
        inspect: { dsl: [], response: [] },
      })
    );
  });

  it('defaults risk fields to Unknown/0 and the name to empty when the record has neither', () => {
    const record = { host: {} } as unknown as EntityStoreRecord;

    const state = buildRiskScoreStateFromEntityRecord(EntityType.host, record, {
      ...options,
      isLoading: true,
      error: new Error('boom'),
    });
    const item = state.data?.[0] as unknown as Record<string, { name: string; risk: object }>;

    expect(item.host.name).toBe('');
    expect(item.host.risk).toEqual(
      expect.objectContaining({
        calculated_level: 'Unknown',
        calculated_score: 0,
        calculated_score_norm: 0,
      })
    );
    // A fresh timestamp is generated when the record has none.
    expect(typeof item['@timestamp']).toBe('string');
    expect(state.loading).toBe(true);
    expect(state.error).toEqual(new Error('boom'));
  });

  it('uses an empty name when the record does not match the requested entity type', () => {
    const record = { host: { name: 'h' } } as unknown as EntityStoreRecord;

    const state = buildRiskScoreStateFromEntityRecord(EntityType.user, record, options);
    const item = state.data?.[0] as unknown as Record<string, { name: string }>;

    expect(item.user.name).toBe('');
  });

  it('adds an asset criticality modifier and category_2_score when criticality is set', () => {
    const record = {
      host: { name: 'h' },
      asset: { criticality: 'high_impact' },
    } as unknown as EntityStoreRecord;

    const state = buildRiskScoreStateFromEntityRecord(EntityType.host, record, options);
    const item = state.data?.[0] as unknown as Record<string, { risk: object }>;

    expect(item.host.risk).toEqual(
      expect.objectContaining({
        category_2_score: 1,
        modifiers: [
          {
            type: 'asset_criticality',
            contribution: 1,
            metadata: { criticality_level: 'high_impact' },
          },
        ],
      })
    );
  });

  it('forwards inspect only when both dsl and response are non-empty', () => {
    const record = { host: { name: 'h' } } as unknown as EntityStoreRecord;
    const inspect = { dsl: ['{"q":1}'], response: ['{"r":1}'] };

    expect(
      buildRiskScoreStateFromEntityRecord(EntityType.host, record, { ...options, inspect }).inspect
    ).toBe(inspect);
    expect(
      buildRiskScoreStateFromEntityRecord(EntityType.host, record, {
        ...options,
        inspect: { dsl: ['{"q":1}'], response: [] },
      }).inspect
    ).toEqual({ dsl: [], response: [] });
  });
});
