/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceGroupingSavedGroup } from '../get_service_grouping_attributes';
import { groupServicesBySavedGroups } from './group_services_by_saved_groups';

const group = (id: string, name: string): ServiceGroupingSavedGroup => ({ id, name });

/** Groups by the saved groups listed for each service. */
const groupBy = (savedGroups: Record<string, ServiceGroupingSavedGroup[]>) =>
  groupServicesBySavedGroups({
    services: Object.keys(savedGroups),
    savedGroupsOf: (service) => savedGroups[service],
  });

describe('groupServicesBySavedGroups', () => {
  it('puts each service in the smallest saved group it matches, and the rest in one group', () => {
    const teams = group('all-teams', 'All of teams 0 and 1');
    const core = group('core', 'Team 0 core');

    const grouping = groupBy({
      'a-core': [teams, core],
      'b-core': [core, teams],
      'c-team-0': [teams],
      'd-team-1': [teams],
      'e-team-1': [teams],
      'f-other': [],
      'g-other': [],
    });

    expect(grouping).toEqual({
      source: 'savedGroups',
      groups: [
        { id: 'savedGroups:core', kind: 'savedGroup', name: 'Team 0 core' },
        { id: 'savedGroups:all-teams', kind: 'savedGroup', name: 'All of teams 0 and 1' },
        { id: 'noSavedGroup', kind: 'noSavedGroup' },
      ],
      assignment: [0, 0, 1, 1, 1, 2, 2],
    });
  });

  it('breaks ties by name, then by id, whatever order the groups are listed in', () => {
    const beta = group('a-id', 'Beta');
    const alpha = group('z-id', 'Alpha');
    const shopB = group('b-id', 'Shop');
    const shopA = group('a-shop', 'Shop');

    for (const [first, second, expected] of [
      [beta, alpha, 'savedGroups:z-id'],
      [alpha, beta, 'savedGroups:z-id'],
      [shopB, shopA, 'savedGroups:a-shop'],
      [shopA, shopB, 'savedGroups:a-shop'],
    ] as const) {
      const { groups, assignment } = groupBy({ service: [first, second] });

      expect(groups[assignment[0]].id).toBe(expected);
    }
  });

  it('tells groups apart by id, so same-named groups stay apart and a group keeps its id when renamed', () => {
    const { groups, assignment } = groupBy({
      a: [group('first', 'Shop')],
      b: [group('second', 'Shop')],
      c: [group('first', 'Shop (renamed)')],
    });

    expect(groups.map(({ id }) => id)).toEqual(['savedGroups:first', 'savedGroups:second']);
    expect(assignment).toEqual([0, 1, 0]);
  });

  it('keeps a saved group that matches a single service', () => {
    const { groups, assignment } = groupBy({
      a: [group('solo', 'Solo')],
      b: [],
      c: [],
    });

    expect(groups).toEqual([
      { id: 'savedGroups:solo', kind: 'savedGroup', name: 'Solo' },
      { id: 'noSavedGroup', kind: 'noSavedGroup' },
    ]);
    expect(assignment).toEqual([0, 1, 1]);
  });

  it('keeps the id unique when a saved group id looks like a special group id', () => {
    const { groups } = groupBy({
      a: [group('noSavedGroup', 'Tricky')],
      b: [],
    });

    expect(groups.map(({ id }) => id)).toEqual(['savedGroups:noSavedGroup', 'noSavedGroup']);
  });
});
