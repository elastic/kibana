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

  it('drops a hit without entity.id, with or without fields', () => {
    expect(
      buildEntityRiskInputFromDocValues({ 'asset.criticality': ['high_impact'] })
    ).toBeUndefined();
    expect(buildEntityRiskInputFromDocValues(undefined)).toBeUndefined();
  });

  it('leaves out a field with several values and an unknown criticality', () => {
    expect(
      buildEntityRiskInputFromDocValues({
        'entity.id': ['host:a'],
        'entity.relationships.resolution.resolved_to': ['host:t', 'host:u'],
        'asset.criticality': ['unknown_level'],
      })
    ).toEqual({ entity: { id: 'host:a' } });
  });
});
