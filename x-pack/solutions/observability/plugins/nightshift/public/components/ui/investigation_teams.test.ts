/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getInvestigationTeams, getTeamCoverage } from './investigation_teams';

describe('getInvestigationTeams', () => {
  it('uses the team when there is no list', () => {
    expect(getInvestigationTeams({ team: 'checkout' })).toEqual(['checkout']);
  });

  it('lists every team, skipping the ones a person removed', () => {
    expect(
      getInvestigationTeams({
        team: 'checkout',
        teams: ['checkout', 'logistics', 'gone'],
        removed_teams: ['gone'],
      })
    ).toEqual(['checkout', 'logistics']);
  });

  it('has no teams when nothing names one', () => {
    expect(getInvestigationTeams({})).toEqual([]);
  });
});

describe('getTeamCoverage', () => {
  it('counts investigations without a team and names the first', () => {
    expect(
      getTeamCoverage([
        { id: 'a', metadata: { team: 'checkout' } },
        { id: 'b', metadata: {} },
        { id: 'c', metadata: { teams: [] } },
      ])
    ).toEqual({ noTeam: 2, firstToReview: 'b' });
  });

  it('reports zero when every investigation has a team', () => {
    expect(getTeamCoverage([{ id: 'a', metadata: { team: 'logistics' } }])).toEqual({ noTeam: 0 });
  });
});
