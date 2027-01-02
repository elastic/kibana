/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getDisplayedEntityRisk } from './get_displayed_entity_risk';

const SINCE = '2026-12-19T13:30:00.000Z';
const riskScore = { min: 72, max: 72 };
const withEntity = (entity: Record<string, unknown>) => [
  { id: 'e1', type: 'entity' as const, entity },
];

describe('getDisplayedEntityRisk', () => {
  it('returns the score for the origin entity', () => {
    expect(getDisplayedEntityRisk({ interactive: true, isOrigin: true, riskScore })).toEqual({
      score: 72,
      change: undefined,
      changeSince: undefined,
    });
  });

  it('returns the change the server sent', () => {
    expect(
      getDisplayedEntityRisk({
        interactive: true,
        isOrigin: true,
        riskScore,
        documentsData: withEntity({
          riskLevel: 'Critical',
          riskScoreChange: 12,
          riskScoreChangeSince: SINCE,
        }),
      })
    ).toEqual({ score: 72, change: 12, changeSince: SINCE });
  });

  it('returns the risk of an origin event actor, which carries risk details but no isOrigin', () => {
    expect(
      getDisplayedEntityRisk({
        interactive: true,
        riskScore,
        documentsData: withEntity({ riskLevel: 'High' }),
      })
    ).toEqual(expect.objectContaining({ score: 72 }));
  });

  it('shows the risk section for a scored actor that only has resolvedFromCount', () => {
    expect(
      getDisplayedEntityRisk({
        interactive: true,
        count: 1,
        riskScore: { min: 60, max: 60 },
        documentsData: withEntity({ resolvedFromCount: 2 }),
      })
    ).toEqual(expect.objectContaining({ score: 60 }));
  });

  it('does not show the risk section for a scored actor with no origin details', () => {
    expect(
      getDisplayedEntityRisk({
        interactive: true,
        count: 1,
        riskScore: { min: 60, max: 60 },
        documentsData: withEntity({ availableInEntityStore: true }),
      })
    ).toBeUndefined();
  });

  it('drops the change time when there is no change', () => {
    expect(
      getDisplayedEntityRisk({
        interactive: true,
        isOrigin: true,
        riskScore,
        documentsData: withEntity({ riskScoreChangeSince: SINCE }),
      })?.changeSince
    ).toBeUndefined();
  });

  it.each([
    ['not interactive', { interactive: false, isOrigin: true, riskScore }],
    ['interactive flag is absent', { isOrigin: true, riskScore }],
    ['grouped', { interactive: true, isOrigin: true, riskScore, count: 2 }],
    ['neither the origin nor carrying risk details', { interactive: true, riskScore }],
    ['without a risk score', { interactive: true, isOrigin: true }],
  ])('returns undefined for a node %s', (_label, node) => {
    expect(getDisplayedEntityRisk(node)).toBeUndefined();
  });
});
