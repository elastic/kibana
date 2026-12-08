/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getInvestigationTeams, getTeamCoverage } from './investigation_teams';

const records = new Map([
  ['checkout', 'confirmed'],
  ['logistics', 'accepted'],
  ['maybe', 'suggested'],
]);

describe('getInvestigationTeams', () => {
  it('treats the named team of an accepted record as accepted', () => {
    expect(getInvestigationTeams({ team: 'checkout', team_status: 'confirmed' }, records)).toEqual([
      { slug: 'checkout', isSuggested: false },
    ]);
  });

  it('shows a team the investigation only suggests as suggested', () => {
    expect(getInvestigationTeams({ team: 'checkout', team_status: 'suggested' }, records)).toEqual([
      { slug: 'checkout', isSuggested: true },
    ]);
  });

  it('shows a team whose record is not accepted yet as suggested', () => {
    expect(getInvestigationTeams({ team: 'maybe', team_status: 'confirmed' }, records)).toEqual([
      { slug: 'maybe', isSuggested: true },
    ]);
  });

  it('lists every team a person added, then the suggestions, skipping dismissed ones', () => {
    expect(
      getInvestigationTeams(
        {
          team: 'checkout',
          teams: ['checkout', 'logistics'],
          team_status: 'confirmed',
          team_suggestions: ['maybe', 'logistics', 'gone'],
          removed_teams: ['gone'],
        },
        records
      )
    ).toEqual([
      { slug: 'checkout', isSuggested: false },
      { slug: 'logistics', isSuggested: false },
      { slug: 'maybe', isSuggested: true },
    ]);
  });

  it('has no teams when nothing names one', () => {
    expect(getInvestigationTeams({}, records)).toEqual([]);
  });
});

describe('getTeamCoverage', () => {
  it('counts investigations without an accepted team, and those with a suggestion', () => {
    const coverage = getTeamCoverage(
      [
        { id: 'a', metadata: { team: 'checkout', team_status: 'confirmed' } },
        { id: 'b', metadata: { team: 'checkout', team_status: 'suggested' } },
        { id: 'c', metadata: { team_suggestions: ['logistics'] } },
        { id: 'd', metadata: {} },
      ],
      records
    );

    expect(coverage).toEqual({ noAccepted: 3, suggested: 2, firstToReview: 'b' });
  });

  it('reports zero when every investigation has an accepted team', () => {
    expect(
      getTeamCoverage(
        [{ id: 'a', metadata: { team: 'logistics', team_status: 'confirmed' } }],
        records
      )
    ).toEqual({ noAccepted: 0, suggested: 0 });
  });
});
