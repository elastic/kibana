/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildEntityRiskInputFromDocValues } from './entity_from_doc_values';

describe('buildEntityRiskInputFromDocValues', () => {
  it('builds an entity from the four doc value fields', () => {
    expect(
      buildEntityRiskInputFromDocValues({
        'entity.id': ['host:a'],
        'entity.relationships.resolution.resolved_to': ['host:t'],
        'asset.criticality': ['high_impact'],
        'entity.attributes.watchlists': ['wl1', 'wl2'],
      })
    ).toEqual({
      entity: {
        id: 'host:a',
        attributes: { watchlists: ['wl1', 'wl2'] },
        relationships: { resolution: { resolved_to: 'host:t' } },
      },
      asset: { criticality: 'high_impact' },
    });
  });

  it('drops a hit without entity.id', () => {
    expect(
      buildEntityRiskInputFromDocValues({ 'asset.criticality': ['high_impact'] })
    ).toBeUndefined();
  });

  it('leaves out a single-valued field that has several values', () => {
    expect(
      buildEntityRiskInputFromDocValues({
        'entity.id': ['host:a'],
        'entity.relationships.resolution.resolved_to': ['host:t', 'host:u'],
        'asset.criticality': ['low_impact', 'high_impact'],
      })
    ).toEqual({ entity: { id: 'host:a' } });
  });

  it('leaves out an unknown criticality level', () => {
    expect(
      buildEntityRiskInputFromDocValues({
        'entity.id': ['host:a'],
        'asset.criticality': ['unknown_level'],
      })
    ).toEqual({ entity: { id: 'host:a' } });
  });

  it('drops a hit that has no fields', () => {
    expect(buildEntityRiskInputFromDocValues(undefined)).toBeUndefined();
  });
});
