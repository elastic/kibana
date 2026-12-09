/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  affectedRoles,
  isUnrouted,
  parseTeamRoles,
  responsibleRoles,
  serializeTeamRoles,
  type InvestigationTeamRole,
} from './team_roles';

const billing: InvestigationTeamRole = {
  team_id: 'billing',
  name: 'Billing',
  role: 'responsible',
  reason: 'alerted_on',
  set_by: 'rule',
  set_at: '2026-12-09T10:00:00.000Z',
  service: 'frontend',
};
const payments: InvestigationTeamRole = {
  ...billing,
  team_id: 'payments',
  name: 'Payments',
  role: 'affected',
  reason: 'impact',
  service: 'checkout-api',
};

describe('team roles', () => {
  it('round-trips through the stored text list and skips entries that are not roles', () => {
    expect(
      parseTeamRoles([...serializeTeamRoles([billing, payments]), 'nope', '{"team_id":"x"}'])
    ).toEqual([billing, payments]);
  });

  it('takes team/teams as the authority for responsible, back compatible with old metadata', () => {
    expect(responsibleRoles({ team: 'billing', team_roles: [billing] })).toEqual([billing]);
    // An investigation from before roles: its team reads as chosen by a person.
    expect(responsibleRoles({ team: 'sre' })).toEqual([
      expect.objectContaining({ team_id: 'sre', role: 'responsible', reason: 'person' }),
    ]);
    // A stored role for a team no longer there is dropped.
    expect(responsibleRoles({ team: 'sre', team_roles: [billing] }).map((r) => r.team_id)).toEqual([
      'sre',
    ]);
  });

  it('never lists a responsible team as affected', () => {
    expect(
      affectedRoles({ team: 'payments', team_roles: [billing, payments] }).map((r) => r.team_id)
    ).toEqual([]);
    expect(
      affectedRoles({ team: 'billing', team_roles: [billing, payments] }).map((r) => r.team_id)
    ).toEqual(['payments']);
  });

  it('is unrouted with no responsible team, or only the fallback', () => {
    expect(isUnrouted({})).toBe(true);
    expect(isUnrouted({ team: 'sre', routing: 'fallback' })).toBe(true);
    expect(isUnrouted({ team: 'billing', routing: 'routed' })).toBe(false);
    expect(isUnrouted({ team: 'billing', removed_teams: ['billing'] })).toBe(true);
  });
});
