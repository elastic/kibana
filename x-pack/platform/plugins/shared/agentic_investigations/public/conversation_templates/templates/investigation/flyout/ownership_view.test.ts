/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { serializeTeamRoles, type InvestigationTeamRole } from '../../../../../common';
import {
  affectedPatch,
  handoverPatch,
  readOwnership,
  responsiblePatch,
  responsibleTeamsPatch,
  servicesPatch,
  withLiveRouting,
} from './ownership_view';

const role = (overrides: Partial<InvestigationTeamRole>): InvestigationTeamRole => ({
  team_id: 'kibana',
  name: 'Kibana',
  role: 'responsible',
  reason: 'alerted_on',
  set_by: 'rule',
  set_at: '2026-12-09T10:00:00.000Z',
  service: 'kibana',
  ...overrides,
});
const AT = '2026-12-09T11:00:00.000Z';

describe('readOwnership', () => {
  it('reads conversation metadata, where roles are JSON text', () => {
    const view = readOwnership({
      team: 'kibana',
      teams: ['kibana'],
      routing: 'routed',
      services: ['kibana', 'elasticsearch'],
      team_roles: serializeTeamRoles([
        role({}),
        role({
          team_id: 'es',
          name: 'Elasticsearch',
          role: 'affected',
          reason: 'impact',
          service: 'elasticsearch',
        }),
      ]),
    });

    expect(view).toMatchObject({
      state: 'routed',
      service: 'kibana',
      responsible: [expect.objectContaining({ team_id: 'kibana', name: 'Kibana' })],
      affected: [expect.objectContaining({ team_id: 'es' })],
      causalServices: [],
      impactedServices: ['kibana', 'elasticsearch'],
    });
  });

  it('reads investigation metadata, where roles are already objects', () => {
    const view = readOwnership({ team: 'kibana', team_roles: [role({ set_by: 'person' })] });
    expect(view.state).toBe('person');
    expect(view.responsible[0].name).toBe('Kibana');
  });

  it.each([
    [{ suggested_owners: ['billing'], services: ['frontend'] }, 'owner_not_confirmed'],
    [{ suggested_owners: ['billing', 'web'], services: ['frontend'] }, 'several_suggested'],
    [{ services: ['frontend'], routing: 'not_recorded' }, 'not_recorded'],
    [{ services: ['frontend'] }, 'no_owner'],
    [{}, 'no_subject'],
    [
      {
        team: 'ops',
        services: ['frontend'],
        team_roles: serializeTeamRoles([role({ team_id: 'ops', name: 'Ops', reason: 'fallback' })]),
      },
      'fallback',
    ],
  ])('derives the state with no request: %j is %s', (metadata, state) => {
    expect(readOwnership(metadata).state).toBe(state);
  });

  it('offers the hand-off only to a team that is not already responsible', () => {
    const base = { team: 'kibana', team_roles: [role({})], handover_service: 'payment-service' };
    expect(readOwnership({ ...base, handover_team: 'payments' }).handover).toEqual({
      team: 'payments',
      name: 'payments',
      service: 'payment-service',
    });
    expect(readOwnership({ ...base, handover_team: 'kibana' }).handover).toBeUndefined();
  });

  it('keeps a fallback team and the owners a person can still confirm', () => {
    const view = readOwnership({
      team: 'ops',
      services: ['frontend'],
      suggested_owners: ['billing'],
      team_roles: [role({ team_id: 'ops', name: 'Ops', reason: 'fallback', service: 'frontend' })],
    });
    expect(view.fallback).toEqual({ team: 'ops', name: 'Ops' });
    expect(view.suggested).toEqual([{ team: 'billing', name: 'billing' }]);
  });
});

describe('optimistic patches', () => {
  it('adds and removes responsible teams, keeping the others', () => {
    const metadata = {
      team: 'kibana',
      teams: ['kibana'],
      team_roles: [
        role({}),
        role({ team_id: 'es', name: 'ES', role: 'affected', reason: 'impact' }),
      ],
    };
    const added = {
      ...metadata,
      ...responsibleTeamsPatch(metadata, {
        add: [role({ team_id: 'es', name: 'ES', reason: 'person', set_by: 'person' })],
      }),
    };
    const next = readOwnership(added);
    expect(next.responsible.map(({ team_id: id }) => id)).toEqual(['kibana', 'es']);
    expect(next.affected).toEqual([]);

    const removed = responsibleTeamsPatch(added, { remove: ['kibana'] });
    expect(removed).toMatchObject({ team: 'es', teams: ['es'], removed_teams: ['kibana'] });
  });

  it('makes a team responsible and drops it from affected', () => {
    const metadata = {
      team: 'kibana',
      team_roles: [
        role({}),
        role({ team_id: 'es', name: 'ES', role: 'affected', reason: 'impact' }),
      ],
      handover_team: 'pay',
      handover_service: 'payment-service',
    };
    const next = readOwnership({
      ...metadata,
      ...responsiblePatch(
        metadata,
        role({ team_id: 'es', name: 'ES', reason: 'person', set_by: 'person', service: undefined })
      ),
    });
    expect(next.responsible.map(({ team_id: id }) => id)).toEqual(['es']);
    expect(next.affected).toEqual([]);
    expect(next.handover).toBeUndefined();
    expect(next.state).toBe('person');
  });

  it('accepts a hand-off, keeping the previous team as affected', () => {
    const metadata = {
      team: 'kibana',
      team_roles: [role({})],
      handover_team: 'pay',
      handover_service: 'payment-service',
    };
    const next = readOwnership({ ...metadata, ...handoverPatch(metadata, true, AT) });
    expect(next.responsible).toEqual([
      expect.objectContaining({ team_id: 'pay', reason: 'likely_cause' }),
    ]);
    expect(next.affected).toEqual([
      expect.objectContaining({ team_id: 'kibana', was_responsible_until: AT }),
    ]);
    expect(handoverPatch(metadata, false, AT)).toEqual({ handover_team: '', handover_service: '' });
  });

  it('adds and removes affected teams, never a responsible one', () => {
    const metadata = { team: 'kibana', team_roles: [role({})] };
    const added = {
      ...metadata,
      ...affectedPatch(
        metadata,
        {
          add: [
            { team: 'es', name: 'ES' },
            { team: 'kibana', name: 'Kibana' },
          ],
        },
        AT
      ),
    };
    expect(readOwnership(added).affected.map(({ team_id: id }) => id)).toEqual(['es']);
    const removed = { ...added, ...affectedPatch(added, { remove: ['es'] }, AT) };
    expect(readOwnership(removed).affected).toEqual([]);
    expect((removed as Record<string, unknown>).removed_teams).toEqual(['es']);
  });
});

describe('the causal and impacted services', () => {
  it('reads an old combined list as impacted, the alerted-on service first', () => {
    const view = readOwnership({ services: ['Kibana', 'elasticsearch', 'fleet'] });
    expect(view.causalServices).toEqual([]);
    expect(view.impactedServices).toEqual(['kibana', 'elasticsearch', 'fleet']);
  });

  it('prefills the causal service from the findings, a likely-cause role or the hand-off', () => {
    expect(readOwnership({ services: ['kibana', 'db'], causal_services: ['db'] })).toMatchObject({
      causalServices: ['db'],
      impactedServices: ['kibana'],
    });
    expect(
      readOwnership({ services: ['kibana', 'db'], handover_team: 'dba', handover_service: 'db' })
    ).toMatchObject({ causalServices: ['db'], impactedServices: ['kibana'] });
    expect(
      readOwnership({
        team: 'dba',
        team_roles: [role({ team_id: 'dba', reason: 'likely_cause', service: 'db' })],
        services: ['kibana', 'db'],
      })
    ).toMatchObject({ causalServices: ['db'], impactedServices: ['kibana'] });
  });

  it('uses what a person chose, and routing keeps its own service and state', () => {
    const view = readOwnership({
      team: 'kibana',
      team_roles: [role({})],
      services: ['kibana', 'checkout', 'fleet'],
      services_set_by_person: true,
      causal_services: ['Checkout'],
      impacted_services: ['Fleet', 'checkout', 'search'],
    });
    expect(view.causalServices).toEqual(['checkout']);
    expect(view.impactedServices).toEqual(['fleet', 'search']);
    expect(view.service).toBe('kibana');
    expect(view.state).toBe('routed');
  });

  it('lets a person clear both lists', () => {
    const view = readOwnership({ services: ['fleet'], services_set_by_person: true });
    expect(view.causalServices).toEqual([]);
    expect(view.impactedServices).toEqual([]);
  });

  it('writes the two lists and the combined list, its first entry staying first', () => {
    expect(
      servicesPatch({ services: ['kibana', 'db'] }, [' DB '], ['fleet', 'db', 'Kibana', 'FLEET'])
    ).toEqual({
      causal_services: ['db'],
      impacted_services: ['fleet', 'kibana'],
      services: ['kibana', 'fleet', 'db'],
      services_set_by_person: true,
    });
    expect(servicesPatch({}, [], ['fleet']).services).toEqual(['fleet']);
  });
});

describe('withLiveRouting', () => {
  const live = {
    state: 'owner_not_confirmed' as const,
    service: 'kibana',
    responsible: [],
    affected: [],
    suggested: [{ team: 'kibana', name: 'Kibana', service: 'kibana', source: 'PagerDuty' }],
    suggested_affected: [{ team: 'search', name: 'Search', service: 'elasticsearch' }],
  };

  it('adds the owner a scan found after the run, and the owners of other impacted services', () => {
    const stored = readOwnership({ services: ['kibana', 'elasticsearch'], routing: 'no_owner' });
    expect(stored.state).toBe('no_owner');

    const view = withLiveRouting(stored, live);

    expect(view.state).toBe('owner_not_confirmed');
    expect(view.suggested.map(({ team }) => team)).toEqual(['kibana']);
    expect(view.suggested_affected?.map(({ team }) => team)).toEqual(['search']);
    // Suggestions never route: nobody is responsible yet.
    expect(view.responsible).toEqual([]);
  });

  it('keeps an unconfirmed owner that is already impacted, and drops a removed team', () => {
    const stored = readOwnership({
      services: ['kibana', 'elasticsearch'],
      suggested_owners: ['kibana'],
      team_roles: [role({ team_id: 'search', name: 'Search', role: 'affected', reason: 'impact' })],
    });

    const view = withLiveRouting(stored, { ...live, suggested: [] }, ['gone']);

    expect(view.state).toBe('no_owner');
    expect(view.suggested).toEqual([]);
    // Already on the investigation, but the link is still open, so the header can ask to confirm it.
    expect(view.suggested_affected).toEqual([
      { team: 'search', name: 'Search', service: 'elasticsearch' },
    ]);
  });

  it('shows a confirmed owner found after the run as impacted, without a suggestion', () => {
    const stored = readOwnership({ services: ['kibana', 'elasticsearch'], routing: 'no_owner' });
    const view = withLiveRouting(stored, {
      ...live,
      affected: [
        {
          team_id: 'search',
          name: 'Search',
          role: 'affected',
          reason: 'impact',
          set_by: 'rule',
          set_at: AT,
          service: 'elasticsearch',
        },
      ],
      suggested_affected: [],
    });

    expect(view.affected.map(({ team_id: id }) => id)).toEqual(['search']);
    expect(view.suggested_affected).toEqual([]);
  });

  it('leaves a routed investigation as it is', () => {
    const stored = readOwnership({
      team: 'kibana',
      teams: ['kibana'],
      team_roles: serializeTeamRoles([role({})]),
    });
    expect(withLiveRouting(stored, live)).toBe(stored);
  });
});
