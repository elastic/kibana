/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getDisplayedEntityBadges } from './get_displayed_entity_badges';

const withEntity = (entity: Record<string, unknown>) => [
  { id: 'e1', type: 'entity' as const, entity },
];

describe('getDisplayedEntityBadges', () => {
  it('returns type, Entity Store and risk for an origin in the store', () => {
    expect(
      getDisplayedEntityBadges({
        interactive: true,
        isOrigin: true,
        documentsData: withEntity({
          engine_type: 'user',
          availableInEntityStore: true,
          riskLevel: 'High',
        }),
      })
    ).toEqual({ entityType: 'user', source: { kind: 'entityStore' }, riskLevel: 'High' });
  });

  it('returns the service type badge', () => {
    expect(
      getDisplayedEntityBadges({
        interactive: true,
        isOrigin: true,
        documentsData: withEntity({ engine_type: 'service', availableInEntityStore: true }),
      })
    ).toEqual(expect.objectContaining({ entityType: 'service' }));
  });

  it('returns the Resolved from N source together with the risk badge', () => {
    expect(
      getDisplayedEntityBadges({
        interactive: true,
        isOrigin: true,
        documentsData: withEntity({
          availableInEntityStore: true,
          resolvedFromCount: 3,
          riskLevel: 'High',
        }),
      })
    ).toEqual(
      expect.objectContaining({ source: { kind: 'resolved', count: 3 }, riskLevel: 'High' })
    );
  });

  it('returns Resolved from N for a group target', () => {
    expect(
      getDisplayedEntityBadges({
        interactive: true,
        documentsData: withEntity({
          engine_type: 'host',
          availableInEntityStore: true,
          resolvedFromCount: 3,
        }),
      })
    ).toEqual(expect.objectContaining({ source: { kind: 'resolved', count: 3 } }));
  });

  it('returns only Observed for an origin not in the store', () => {
    const badges = getDisplayedEntityBadges({
      interactive: true,
      isOrigin: true,
      documentsData: withEntity({ availableInEntityStore: false }),
    });
    expect(badges).toEqual({ source: { kind: 'observed' } });
    expect(badges).not.toHaveProperty('entityType');
    expect(badges).not.toHaveProperty('riskLevel');
  });

  it('omits the risk badge of an entity that is not in the store', () => {
    expect(
      getDisplayedEntityBadges({
        interactive: true,
        isOrigin: true,
        documentsData: withEntity({ availableInEntityStore: false, riskLevel: 'High' }),
      })
    ).not.toHaveProperty('riskLevel');
  });

  it('omits the type badge for a generic entity', () => {
    expect(
      getDisplayedEntityBadges({
        interactive: true,
        isOrigin: true,
        documentsData: withEntity({ engine_type: 'generic', availableInEntityStore: true }),
      })
    ).not.toHaveProperty('entityType');
  });

  it('omits the risk badge without a level', () => {
    expect(
      getDisplayedEntityBadges({
        interactive: true,
        isOrigin: true,
        documentsData: withEntity({ engine_type: 'host', availableInEntityStore: true }),
      })
    ).not.toHaveProperty('riskLevel');
  });

  it('returns undefined for a non-origin card', () => {
    expect(
      getDisplayedEntityBadges({
        interactive: true,
        documentsData: withEntity({
          availableInEntityStore: true,
          engine_type: 'host',
          riskScore: 50,
        }),
      })
    ).toBeUndefined();
  });

  it('returns undefined in the preview', () => {
    expect(
      getDisplayedEntityBadges({
        interactive: false,
        isOrigin: true,
        documentsData: withEntity({ availableInEntityStore: true, riskLevel: 'High' }),
      })
    ).toBeUndefined();
  });

  it('returns undefined for a grouped node', () => {
    expect(
      getDisplayedEntityBadges({
        interactive: true,
        count: 3,
        isOrigin: true,
        documentsData: withEntity({ availableInEntityStore: true, riskLevel: 'High' }),
      })
    ).toBeUndefined();
  });
});
