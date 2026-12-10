/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getInvestigationTeamBadges, getInvestigationTeams } from './investigation_teams';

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

describe('getInvestigationTeamBadges', () => {
  it('combines responsible and impacted, then suggested-only teams', () => {
    expect(
      getInvestigationTeamBadges({
        team: 'checkout',
        teams: ['checkout'],
        affected_teams: ['logistics', 'checkout'],
        suggested_owners: ['fulfillment'],
        team_suggestions: ['search'],
      })
    ).toEqual([
      { slug: 'checkout', suggested: false },
      { slug: 'logistics', suggested: false },
      { slug: 'fulfillment', suggested: true },
      { slug: 'search', suggested: true },
    ]);
  });

  it('skips removed teams and does not double-list a suggested team that is already confirmed', () => {
    expect(
      getInvestigationTeamBadges({
        team: 'checkout',
        teams: ['checkout'],
        affected_teams: ['gone'],
        removed_teams: ['gone'],
        suggested_owners: ['checkout', 'fulfillment'],
      })
    ).toEqual([
      { slug: 'checkout', suggested: false },
      { slug: 'fulfillment', suggested: true },
    ]);
  });
});
