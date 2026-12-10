/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { parseTeamRoles, serializeTeamRoles } from '@kbn/agentic-investigations-plugin/common';
import type { Team } from '../../common/ownership';
import { applyOwnership } from './apply_ownership';
import {
  decideHandover,
  getRoutingView,
  onOwnerAccepted,
  setAffectedTeams,
  setInvestigationServices,
  setResponsibleTeam,
  type RoutingDeps,
} from './investigation_routing';
import { offerHandover, recordInvestigationServices } from './recorder_ownership';
import { setupOwnership } from './ownership_test_utils';

const request = httpServerMock.createKibanaRequest();
const NOW = new Date('2026-12-09T10:00:00.000Z');

/** One investigation's metadata, patched in place like the conversation client would. */
const fakeConversations = (initial: Record<string, unknown> = {}, createdAt?: string) => {
  let metadata = { ...initial };
  const events: Array<{ type: string; data: Record<string, unknown> }> = [];
  return {
    conversations: {
      get: jest.fn(async () => ({ metadata, created_at: createdAt })),
      patchMetadata: jest.fn(async (_id: string, patch: Record<string, unknown>) => {
        metadata = { ...metadata, ...patch };
      }),
      addEvents: jest.fn(async ({ events: added }: { events: typeof events }) => {
        events.push(...added);
      }),
    },
    metadata: () => metadata,
    events,
  };
};

const seedTeams = (teams: Array<Partial<Team> & { slug: string }>) =>
  teams.map((team) => ({
    name: team.slug.toUpperCase(),
    status: 'accepted' as const,
    aliases: [],
    history: [],
    services: [],
    ...team,
  }));

const setup = (
  teams: Array<Partial<Team> & { slug: string }>,
  metadata = {},
  fallback?: string
) => {
  const ownership = setupOwnership();
  ownership.seed({ teams: seedTeams(teams) });
  const fake = fakeConversations(metadata);
  const client = {
    ...ownership.client,
    getFallbackTeam: async () => fallback,
  };
  const deps: RoutingDeps = {
    conversations: fake.conversations,
    ownership: client,
    request,
    alertServices: async () => ['frontend'],
    now: () => NOW,
  };
  return { ...fake, ownership, client, deps };
};

describe('investigation routing view', () => {
  it('shows a routed team with who confirmed the owner link', async () => {
    const { deps, client } = setup([
      {
        slug: 'billing',
        services: [
          {
            name: 'frontend',
            status: 'accepted',
            accepted: { by: 'Roshan', via: 'ui', at: '2026-12-01T00:00:00.000Z' },
          },
        ],
      },
    ]);
    await applyOwnership({
      conversations: deps.conversations,
      conversationId: 'c1',
      subjectServices: ['frontend'],
      teams: await client.listTeams(request),
    });

    const view = await getRoutingView(deps, 'c1');

    expect(view.state).toBe('routed');
    expect(view.responsible).toEqual([
      expect.objectContaining({
        team_id: 'billing',
        name: 'BILLING',
        reason: 'alerted_on',
        service: 'frontend',
        confirmed_by: 'Roshan',
      }),
    ]);
  });

  it('shows a suggested owner, with its source, when the link is not confirmed', async () => {
    const { deps } = setup([
      {
        slug: 'billing',
        status: 'suggested',
        services: [{ name: 'frontend', status: 'suggested', source: 'PagerDuty' }],
      },
    ]);

    const view = await getRoutingView(deps, 'c1');

    expect(view).toMatchObject({
      state: 'owner_not_confirmed',
      service: 'frontend',
      responsible: [],
      suggested: [{ team: 'billing', name: 'BILLING', source: 'PagerDuty', service: 'frontend' }],
    });
  });

  it('offers a team a scan linked after the investigation ran, with its evidence', async () => {
    const { deps } = setup(
      [
        {
          slug: 'kibana',
          name: 'Kibana',
          status: 'suggested',
          services: [
            {
              name: 'kibana',
              status: 'suggested',
              source: 'GitHub',
              meta: {
                owner: {
                  observation: {
                    value: 'Kibana',
                    source: 'GitHub',
                    evidence_source: 'github',
                    evidence:
                      'CODEOWNERS https://github.com/elastic/kibana/blob/main/.github/CODEOWNERS',
                    seen_at: '2026-12-02T00:00:00.000Z',
                  },
                },
              },
            },
          ],
        },
        {
          slug: 'search',
          name: 'Search',
          services: [{ name: 'elasticsearch', status: 'accepted' }],
        },
      ],
      // Stored by the run, before the scan: no team, no suggestion.
      { services: ['kibana', 'elasticsearch'], routing: 'no_owner', suggested_owners: [] }
    );
    const view = await getRoutingView({ ...deps, alertServices: async () => ['kibana'] }, 'c1');

    expect(view.state).toBe('owner_not_confirmed');
    expect(view.responsible).toEqual([]);
    expect(view.suggested).toEqual([
      expect.objectContaining({
        team: 'kibana',
        name: 'Kibana',
        service: 'kibana',
        evidence: expect.objectContaining({ evidence_source: 'github' }),
      }),
    ]);
    expect(view.affected.map(({ team_id: id }) => id)).toEqual(['search']);
    // Search already owns elasticsearch, so it is impacted, not a "may own" suggestion.
    expect(view.suggested_affected).toEqual([]);
  });

  it('suggests the first impacted service owner when the alert names no service', async () => {
    const { deps } = setup(
      [
        {
          slug: 'kibana',
          name: 'Kibana',
          status: 'suggested',
          services: [{ name: 'kibana', status: 'suggested', source: 'PagerDuty' }],
        },
      ],
      { services: ['kibana'] }
    );

    const view = await getRoutingView({ ...deps, alertServices: async () => [] }, 'c1');

    expect(view).toMatchObject({
      state: 'owner_not_confirmed',
      service: 'kibana',
      responsible: [],
      suggested: [{ team: 'kibana', service: 'kibana' }],
    });
  });

  it('does not offer a team a person removed from the investigation', async () => {
    const { deps } = setup(
      [
        { slug: 'search', services: [{ name: 'elasticsearch', status: 'suggested' }] },
        { slug: 'billing', services: [{ name: 'frontend', status: 'accepted' }] },
      ],
      { services: ['frontend', 'elasticsearch'], removed_teams: ['search'] }
    );

    const view = await getRoutingView(deps, 'c1');

    expect(view.suggested_affected).toEqual([]);
  });

  it('accepting the suggested owner confirms the link, the service and the team', async () => {
    const { deps, client, metadata } = setup(
      [
        {
          slug: 'kibana',
          name: 'Kibana',
          status: 'suggested',
          services: [{ name: 'kibana', status: 'suggested', source: 'PagerDuty' }],
        },
      ],
      { services: ['kibana'] }
    );

    await setResponsibleTeam({ ...deps, alertServices: async () => ['kibana'] }, 'c1', {
      team: 'kibana',
      service: 'kibana',
      confirmLink: true,
    });

    const [kibana] = await client.listTeams(request);
    expect(kibana.status).toBe('accepted');
    expect(kibana.services[0].status).toBe('accepted');
    expect(metadata()).toMatchObject({ team: 'kibana', routing: 'person' });
  });

  it('says when nobody owns the service, or it is not recorded', async () => {
    expect((await getRoutingView(setup([{ slug: 'sre' }]).deps, 'c1')).state).toBe('not_recorded');
  });

  it('shows the fallback line when the fallback team has it', async () => {
    const { deps, client } = setup([{ slug: 'sre' }], {}, 'sre');
    await applyOwnership({
      conversations: deps.conversations,
      conversationId: 'c1',
      subjectServices: ['frontend'],
      teams: await client.listTeams(request),
      fallbackTeam: 'sre',
    });

    const view = await getRoutingView(deps, 'c1');

    expect(view.state).toBe('fallback');
    expect(view.fallback).toEqual({ team: 'sre', name: 'SRE' });
    expect(view.responsible).toEqual([expect.objectContaining({ reason: 'fallback' })]);
  });
});

describe('confirm owner from an investigation', () => {
  it('accepts the link (and the team and service), routes this investigation, and records who', async () => {
    const { deps, metadata, events, ownership } = setup([
      {
        slug: 'billing',
        status: 'suggested',
        services: [{ name: 'frontend', status: 'suggested', source: 'PagerDuty' }],
      },
    ]);

    await setResponsibleTeam(deps, 'c1', {
      team: 'billing',
      service: 'frontend',
      confirmLink: true,
    });

    const stored = ownership.stored()!.teams[0];
    expect(stored.status).toBe('accepted');
    expect(stored.accepted?.by).toBe('Ana');
    expect(stored.services[0]).toMatchObject({ status: 'accepted', accepted: { by: 'Ana' } });

    expect(metadata()).toMatchObject({
      team: 'billing',
      teams: ['billing'],
      team_set_by_person: true,
      routing: 'person',
    });
    expect(parseTeamRoles(metadata().team_roles as string[])).toEqual([
      {
        team_id: 'billing',
        name: 'BILLING',
        role: 'responsible',
        reason: 'alerted_on',
        set_by: 'person',
        set_at: NOW.toISOString(),
        service: 'frontend',
        set_by_user: 'Ana',
      },
    ]);
    expect(events).toEqual([{ type: 'investigation_team_changed', data: { team: 'billing' } }]);
  });

  it('adds and removes responsible teams, keeping the others', async () => {
    const { deps, metadata } = setup([{ slug: 'web' }, { slug: 'db' }, { slug: 'cache' }], {
      team: 'web',
      teams: ['web'],
    });

    await setResponsibleTeam(deps, 'c1', { add: ['db', 'cache'] });
    expect(metadata()).toMatchObject({
      team: 'web',
      teams: ['web', 'db', 'cache'],
      team_set_by_person: true,
    });

    await setResponsibleTeam(deps, 'c1', { remove: ['web'] });
    expect(metadata()).toMatchObject({
      team: 'db',
      teams: ['db', 'cache'],
      removed_teams: ['web'],
    });

    await setResponsibleTeam(deps, 'c1', { add: ['web'] });
    expect(metadata().teams).toEqual(['db', 'cache', 'web']);
    expect(metadata().removed_teams).toEqual([]);
  });

  it('routes another open investigation of the same service once the owner is accepted', async () => {
    const { deps, client } = setup([
      {
        slug: 'billing',
        status: 'suggested',
        services: [{ name: 'frontend', status: 'suggested' }],
      },
    ]);
    const other = fakeConversations({}, '2026-12-08T00:00:00.000Z');
    await applyOwnership({
      conversations: other.conversations,
      conversationId: 'c2',
      subjectServices: ['frontend'],
      teams: await client.listTeams(request),
    });
    const before = other.metadata();

    await setResponsibleTeam(deps, 'c1', {
      team: 'billing',
      service: 'frontend',
      confirmLink: true,
    });

    expect(before.team).toBeUndefined();
    // The accept re-applies ownership to what concerns the service: the older investigation
    // now goes to the confirmed owner.
    const reapply = jest.fn(async () => {
      await applyOwnership({
        conversations: other.conversations,
        conversationId: 'c2',
        subjectServices: ['frontend'],
        teams: await client.listTeams(request),
      });
    });
    await onOwnerAccepted({ reapply, request, service: 'frontend', team: 'billing' });
    expect(reapply).toHaveBeenCalledWith(request, ['frontend'], {
      openOnly: true,
      clearWhenUnowned: false,
    });
    expect(other.metadata().team).toBe('billing');
  });

  it('never fails the accept when the re-apply fails', async () => {
    const warn = jest.fn();
    await expect(
      onOwnerAccepted({
        reapply: async () => {
          throw new Error('boom');
        },
        request,
        service: 'frontend',
        logger: { warn },
      })
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});

describe('hand-off to the team that owns the cause', () => {
  const responsible = serializeTeamRoles([
    {
      team_id: 'web',
      name: 'WEB',
      role: 'responsible',
      reason: 'alerted_on',
      set_by: 'rule',
      set_at: '2026-12-09T09:00:00.000Z',
      service: 'frontend',
    },
  ]);

  it('makes the cause owner responsible and keeps the previous team as affected', async () => {
    const { deps, metadata, events } = setup([{ slug: 'web' }, { slug: 'db' }], {
      team: 'web',
      teams: ['web'],
      team_roles: responsible,
      handover_team: 'db',
      handover_service: 'postgres',
    });

    await decideHandover(deps, 'c1', true);

    expect(metadata()).toMatchObject({
      team: 'db',
      teams: ['db'],
      affected_teams: ['web'],
      handover_team: '',
      handover_service: '',
      team_set_by_person: true,
    });
    expect(parseTeamRoles(metadata().team_roles as string[])).toEqual([
      expect.objectContaining({
        team_id: 'db',
        role: 'responsible',
        reason: 'likely_cause',
        set_by: 'person',
        service: 'postgres',
      }),
      expect.objectContaining({
        team_id: 'web',
        role: 'affected',
        was_responsible_until: NOW.toISOString(),
      }),
    ]);
    expect(events).toEqual([
      { type: 'investigation_team_changed', data: { team: 'db', previous_team: 'web' } },
    ]);
  });

  it('declining drops the offer and changes nothing else', async () => {
    const { deps, metadata } = setup([{ slug: 'web' }, { slug: 'db' }], {
      team: 'web',
      teams: ['web'],
      handover_team: 'db',
      handover_service: 'postgres',
    });

    await decideHandover(deps, 'c1', false);

    expect(metadata()).toMatchObject({ team: 'web', handover_team: '', handover_service: '' });
  });
});

describe('affected teams a person adds or removes', () => {
  const roles = serializeTeamRoles([
    {
      team_id: 'web',
      name: 'WEB',
      role: 'responsible',
      reason: 'alerted_on',
      set_by: 'rule',
      set_at: '2026-12-09T09:00:00.000Z',
      service: 'frontend',
    },
    {
      team_id: 'db',
      name: 'DB',
      role: 'affected',
      reason: 'impact',
      set_by: 'rule',
      set_at: '2026-12-09T09:00:00.000Z',
      service: 'postgres',
    },
  ]);

  it('adds a team as affected by a person, never one that is responsible', async () => {
    const { deps, metadata } = setup([{ slug: 'web' }, { slug: 'db' }, { slug: 'pay' }], {
      team: 'web',
      teams: ['web'],
      team_roles: roles,
      affected_teams: ['db'],
      removed_teams: ['pay'],
    });

    await setAffectedTeams(deps, 'c1', { add: ['pay', 'web'] });

    expect(metadata()).toMatchObject({
      team: 'web',
      affected_teams: ['db', 'pay'],
      removed_teams: [],
    });
    expect(parseTeamRoles(metadata().team_roles as string[])).toEqual([
      expect.objectContaining({ team_id: 'web', role: 'responsible' }),
      expect.objectContaining({ team_id: 'db', role: 'affected' }),
      expect.objectContaining({
        team_id: 'pay',
        name: 'PAY',
        role: 'affected',
        reason: 'person',
        set_by: 'person',
        set_at: NOW.toISOString(),
      }),
    ]);
  });

  it('removes an affected team and remembers it, so the findings do not add it back', async () => {
    const { deps, metadata } = setup([{ slug: 'web' }, { slug: 'db' }], {
      team: 'web',
      teams: ['web'],
      team_roles: roles,
      affected_teams: ['db'],
    });

    await setAffectedTeams(deps, 'c1', { remove: ['db'] });

    expect(metadata()).toMatchObject({ team: 'web', affected_teams: [], removed_teams: ['db'] });
    expect(parseTeamRoles(metadata().team_roles as string[]).map(({ team_id: id }) => id)).toEqual([
      'web',
    ]);
  });

  it('writes nothing when nothing changes', async () => {
    const { deps, conversations } = setup([{ slug: 'web' }, { slug: 'db' }], {
      team: 'web',
      teams: ['web'],
      team_roles: roles,
    });

    await setAffectedTeams(deps, 'c1', { add: ['db', 'web'], remove: ['other'] });

    expect(conversations.patchMetadata).not.toHaveBeenCalled();
  });
});

describe('causal and impacted services a person chooses', () => {
  const owned = (name: string) => [{ name, status: 'accepted' as const }] as never;

  it('writes the two lists and the combined list, keeps Responsible, and fills Impacted from owners', async () => {
    const { deps, metadata } = setup(
      [
        { slug: 'web' },
        {
          slug: 'commerce',
          name: 'Commerce',
          services: [
            {
              name: 'cart',
              status: 'accepted',
              accepted: { by: 'Ana', via: 'ui', at: '2026-12-01T00:00:00.000Z' },
            },
          ],
        },
      ],
      {
        team: 'web',
        teams: ['web'],
        team_set_by_person: true,
        team_roles: serializeTeamRoles([
          {
            team_id: 'web',
            name: 'WEB',
            role: 'responsible',
            reason: 'person',
            set_by: 'person',
            set_at: '2026-12-01T00:00:00.000Z',
          },
        ]),
        services: ['frontend', 'postgres'],
        routing: 'person',
      }
    );

    await setInvestigationServices(deps, 'c1', {
      causal: [' Checkout '],
      impacted: ['Frontend', 'checkout', 'cart, search'],
    });

    expect(metadata()).toMatchObject({
      causal_services: ['checkout'],
      impacted_services: ['frontend', 'cart', 'search'],
      // The alerted-on service stays first while it is listed.
      services: ['frontend', 'cart', 'search', 'checkout'],
      services_set_by_person: true,
      team: 'web',
      teams: ['web'],
      routing: 'person',
    });
    expect(parseTeamRoles(metadata().team_roles as string[])).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ team_id: 'web', role: 'responsible' }),
        expect.objectContaining({ team_id: 'commerce', role: 'affected', service: 'cart' }),
      ])
    );
  });

  it('shows owners of impacted services as affected even when already routed', async () => {
    const { deps } = setup(
      [
        {
          slug: 'web',
          services: [
            {
              name: 'frontend',
              status: 'accepted',
              accepted: { by: 'Roshan', via: 'ui', at: '2026-12-01T00:00:00.000Z' },
            },
          ],
        },
        {
          slug: 'storefront',
          name: 'Storefront',
          services: [
            {
              name: 'checkout',
              status: 'accepted',
              accepted: { by: 'Ana', via: 'ui', at: '2026-12-01T00:00:00.000Z' },
            },
          ],
        },
      ],
      {
        team: 'web',
        teams: ['web'],
        team_roles: serializeTeamRoles([
          {
            team_id: 'web',
            name: 'WEB',
            role: 'responsible',
            reason: 'alerted_on',
            set_by: 'rule',
            set_at: '2026-12-01T00:00:00.000Z',
            service: 'frontend',
          },
        ]),
        causal_services: ['frontend'],
        impacted_services: ['checkout'],
        services: ['frontend', 'checkout'],
        routing: 'routed',
      }
    );

    const view = await getRoutingView(deps, 'c1');

    expect(view.state).toBe('routed');
    expect(view.affected).toEqual([
      expect.objectContaining({ team_id: 'storefront', service: 'checkout' }),
    ]);
  });

  it('makes the accepted owner of the causal service responsible', async () => {
    const { deps, metadata } = setup(
      [{ slug: 'web' }, { slug: 'db', services: owned('postgres') }],
      { team: 'web', teams: ['web'], routing: 'routed' }
    );

    await setInvestigationServices(deps, 'c1', { causal: ['postgres'], impacted: ['frontend'] });

    expect(metadata()).toMatchObject({ team: 'db', teams: ['db'] });
  });

  it('offers nothing for an owner that is already responsible or was declined, and drops a stale offer', async () => {
    const { deps, metadata } = setup(
      [
        { slug: 'web', services: owned('frontend') },
        { slug: 'db', services: owned('postgres') },
      ],
      {
        team: 'web',
        teams: ['web'],
        removed_teams: ['db'],
        handover_team: 'db',
        handover_service: 'postgres',
      }
    );

    await setInvestigationServices(deps, 'c1', { causal: ['frontend', 'postgres'], impacted: [] });

    expect(metadata()).toMatchObject({ handover_team: '', handover_service: '' });
  });

  it('can clear the causal service', async () => {
    const { deps, metadata } = setup([], { services: ['frontend', 'postgres'] });

    await setInvestigationServices(deps, 'c1', { causal: [], impacted: ['postgres'] });

    expect(metadata()).toMatchObject({
      causal_services: [],
      impacted_services: ['postgres'],
      services: ['postgres'],
    });
  });
});

describe('the cause the findings name', () => {
  it('becomes the causal service, unless a person chose the services', async () => {
    const first = setup([], {});
    await offerHandover({
      ownership: first.client as never,
      request,
      conversations: first.conversations,
      conversationId: 'c1',
      causeService: 'Postgres',
    });
    expect(first.metadata()).toMatchObject({ causal_services: ['postgres'] });

    const chosen = setup([], { services_set_by_person: true, causal_services: ['cart'] });
    await offerHandover({
      ownership: chosen.client as never,
      request,
      conversations: chosen.conversations,
      conversationId: 'c1',
      causeService: 'postgres',
    });
    expect(chosen.metadata()).toMatchObject({ causal_services: ['cart'] });
  });
});

describe('what the agent states at the end of a run', () => {
  const teams = [
    { slug: 'db', services: [{ name: 'postgres', status: 'accepted' as const }] },
    { slug: 'web', services: [{ name: 'frontend', status: 'suggested' as const }] },
    { slug: 'api', services: [{ name: 'cart', status: 'suggested' as const }] },
  ];

  it('records the cause and the impacted services, never the cause as impacted', async () => {
    const { conversations, metadata } = setup(teams, {});
    await recordInvestigationServices({
      conversations,
      conversationId: 'c1',
      causeService: 'Postgres',
      impactedServices: ['frontend', 'cart', 'postgres'],
    });
    expect(metadata()).toMatchObject({
      causal_services: ['postgres'],
      impacted_services: ['frontend', 'cart'],
    });
  });

  it('takes the Services line as impacted when there is no Impacted line, and keeps a person choice', async () => {
    const first = setup(teams, {});
    await recordInvestigationServices({
      conversations: first.conversations,
      conversationId: 'c1',
      causeService: 'postgres',
      services: ['postgres', 'frontend'],
    });
    expect(first.metadata()).toMatchObject({ impacted_services: ['frontend'] });

    const chosen = setup(teams, { services_set_by_person: true, causal_services: ['cart'] });
    await recordInvestigationServices({
      conversations: chosen.conversations,
      conversationId: 'c1',
      causeService: 'postgres',
      impactedServices: ['frontend'],
    });
    expect(chosen.metadata()).toEqual({ services_set_by_person: true, causal_services: ['cart'] });
  });

  it('suggests the causal service owner as responsible and the others as impacted, routing nobody', async () => {
    const { deps, conversations, metadata } = setup(teams, {});
    await recordInvestigationServices({
      conversations,
      conversationId: 'c1',
      causeService: 'postgres',
      impactedServices: ['frontend', 'cart'],
    });
    const view = await getRoutingView({ ...deps, alertServices: async () => [] }, 'c1');

    expect(view.responsible).toEqual([]);
    expect(view.suggested.map(({ team }) => team)).toEqual(['db']);
    expect(view.suggested_affected?.map(({ team }) => team).sort()).toEqual(['api', 'web']);
    expect(metadata().team).toBeUndefined();
  });

  it('falls back to the first impacted service owner when no cause was stated', async () => {
    const { deps, conversations } = setup(teams, {});
    await recordInvestigationServices({
      conversations,
      conversationId: 'c1',
      impactedServices: ['frontend'],
    });
    const view = await getRoutingView({ ...deps, alertServices: async () => [] }, 'c1');
    expect(view.suggested.map(({ team }) => team)).toEqual(['web']);
  });

  it('stores the suggestion and the impacted teams when the run is applied', async () => {
    const { deps, conversations, metadata, client } = setup(teams, {
      causal_services: ['postgres'],
      impacted_services: ['frontend', 'cart'],
    });
    await applyOwnership({
      conversations,
      conversationId: 'c1',
      subjectServices: [],
      impactServices: ['postgres', 'frontend', 'cart'],
      teams: await client.listTeams(deps.request),
      now: NOW,
    });
    expect(metadata()).toMatchObject({ team: 'db', teams: ['db'] });
    expect((metadata().affected_teams as string[]).sort()).toEqual(['api', 'web']);
  });
});
