/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isOriginCardEntity } from './is_origin_card_entity';

const withEntity = (entity: Record<string, unknown>) => [
  { id: 'e1', type: 'entity' as const, entity },
];

describe('isOriginCardEntity', () => {
  it('is true for the origin entity, even without documents', () => {
    expect(isOriginCardEntity({ isOrigin: true })).toBe(true);
  });

  it.each([
    ['a risk level', { riskLevel: 'High' }],
    ['a risk score change of zero', { riskScoreChange: 0 }],
    ['a resolved-from count', { resolvedFromCount: 2 }],
  ])('is true for an entity with %s', (_, entity) => {
    expect(isOriginCardEntity({ documentsData: withEntity(entity) })).toBe(true);
  });

  it('is false for an entity with none of the origin-only details', () => {
    expect(
      isOriginCardEntity({
        documentsData: withEntity({
          riskScore: 50,
          availableInEntityStore: true,
          engine_type: 'host',
        }),
      })
    ).toBe(false);
  });

  it('is false without documents or the origin flag', () => {
    expect(isOriginCardEntity({})).toBe(false);
  });
});
