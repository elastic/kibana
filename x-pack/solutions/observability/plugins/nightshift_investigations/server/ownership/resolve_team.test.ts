/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Team } from '../../common/ownership';
import { applyOwnership } from './apply_ownership';
import { resolveTeam } from './resolve_team';

const team = (
  slug: string,
  services: Array<[string, 'confirmed' | 'suggested' | 'dismissed', string?]>
): Team => ({
  slug,
  name: slug.toUpperCase(),
  status: 'confirmed',
  aliases: [],
  history: [],
  services: services.map(([name, status, source]) => ({
    name,
    status,
    ...(source ? { source } : {}),
  })),
});

describe('resolveTeam', () => {
  it('assigns the owner of the alerted service', () => {
    const resolved = resolveTeam({
      services: ['Checkout'],
      teams: [team('payments', [['checkout', 'confirmed']])],
    });

    expect(resolved).toMatchObject({ team: 'payments', teams: ['payments'] });
    expect(resolved?.source).toBe('Checkout is owned by PAYMENTS');
  });

  it('counts an owner of any status except dismissed', () => {
    const resolved = resolveTeam({
      services: ['fleet-server'],
      teams: [
        team('streams', [['fleet-server', 'suggested', 'GitHub']]),
        { ...team('gone', [['fleet-server', 'confirmed']]), status: 'dismissed' },
        team('other', [['fleet-server', 'dismissed']]),
      ],
    });

    expect(resolved).toMatchObject({ team: 'streams', teams: ['streams'] });
  });

  it('gives the first service owner as the team and every distinct owner in service order', () => {
    expect(
      resolveTeam({
        services: ['checkout', 'shipping', 'cart'],
        teams: [
          team('cart-team', [['cart', 'suggested']]),
          team('logistics', [['shipping', 'confirmed']]),
          team('payments', [
            ['checkout', 'suggested'],
            ['cart', 'confirmed'],
          ]),
          team('unrelated', [['email', 'confirmed']]),
        ],
      })
    ).toMatchObject({ team: 'payments', teams: ['payments', 'logistics', 'cart-team'] });
  });

  it('skips a team a person removed', () => {
    expect(
      resolveTeam({
        services: ['checkout', 'shipping'],
        teams: [
          team('payments', [['checkout', 'confirmed']]),
          team('logistics', [['shipping', 'confirmed']]),
        ],
        removed: ['payments'],
      })
    ).toMatchObject({ team: 'logistics', teams: ['logistics'] });
  });

  it('gives no team for a service nobody owns', () => {
    expect(resolveTeam({ services: ['mystery'], teams: [team('x', [['a', 'confirmed']])] })).toBe(
      undefined
    );
  });
});

describe('applyOwnership', () => {
  const makeConversations = (metadata: Record<string, unknown>, createdAt?: string) => ({
    get: jest.fn().mockResolvedValue({ metadata, created_at: createdAt }),
    patchMetadata: jest.fn().mockResolvedValue({}),
  });
  const teams = [team('payments', [['checkout', 'confirmed']])];
  const now = new Date('2026-12-09T10:00:00.000Z');

  it('records the services, the responsible team (team/teams too) and its role', async () => {
    const conversations = makeConversations({});

    const result = await applyOwnership({
      conversations,
      conversationId: 'c1',
      subjectServices: ['Checkout'],
      teams,
      now,
    });

    expect(result).toMatchObject({ changed: true, team: 'payments' });
    const patch = conversations.patchMetadata.mock.calls[0][1];
    expect(patch).toMatchObject({
      services: ['checkout'],
      team: 'payments',
      team_status: 'confirmed',
      team_source: 'checkout is owned by PAYMENTS',
      teams: ['payments'],
      routing: 'routed',
    });
    expect(patch.team_roles.map((entry: string) => JSON.parse(entry))).toEqual([
      {
        team_id: 'payments',
        name: 'PAYMENTS',
        role: 'responsible',
        reason: 'alerted_on',
        set_by: 'rule',
        set_at: now.toISOString(),
        service: 'checkout',
      },
    ]);
  });

  it('does not route on a suggested owner, and records the owner to confirm', async () => {
    const conversations = makeConversations({});

    await applyOwnership({
      conversations,
      conversationId: 'c1',
      subjectServices: ['checkout'],
      teams: [team('billing', [['checkout', 'suggested', 'PagerDuty']])],
    });

    const patch = conversations.patchMetadata.mock.calls[0][1];
    expect(patch).not.toHaveProperty('team', 'billing');
    expect(patch).toMatchObject({ routing: 'owner_not_confirmed', suggested_owners: ['billing'] });
  });

  it('routes to the fallback team when nobody confirmed owns the alerted service', async () => {
    const conversations = makeConversations({});

    await applyOwnership({
      conversations,
      conversationId: 'c1',
      subjectServices: ['checkout'],
      teams: [team('sre', [])],
      fallbackTeam: 'sre',
    });

    expect(conversations.patchMetadata.mock.calls[0][1]).toMatchObject({
      team: 'sre',
      teams: ['sre'],
      routing: 'fallback',
    });
  });

  it('never changes a team a person chose, but still records services and affected teams', async () => {
    const conversations = makeConversations({ team: 'platform', team_set_by_person: true });

    const result = await applyOwnership({
      conversations,
      conversationId: 'c1',
      subjectServices: ['checkout'],
      impactServices: ['cart'],
      teams: [...teams, team('carts', [['cart', 'suggested']])],
    });

    expect(result).toMatchObject({ changed: true, skippedPersonSet: true });
    const patch = conversations.patchMetadata.mock.calls[0][1];
    expect(patch).not.toHaveProperty('team');
    expect(patch).toMatchObject({ services: ['checkout', 'cart'], affected_teams: ['carts'] });
  });

  it('sets affected teams from the impacted services after the run, never as responsible', async () => {
    const conversations = makeConversations({ removed_teams: ['cart-team'] });

    await applyOwnership({
      conversations,
      conversationId: 'c1',
      subjectServices: ['checkout'],
      impactServices: ['shipping', 'cart'],
      teams: [
        ...teams,
        team('logistics', [['shipping', 'suggested']]),
        team('cart-team', [['cart', 'confirmed']]),
      ],
    });

    const patch = conversations.patchMetadata.mock.calls[0][1];
    expect(patch).toMatchObject({ team: 'payments', teams: ['payments'] });
    expect(patch.affected_teams).toEqual(['logistics']);
    expect(
      patch.team_roles.map((entry: string) => JSON.parse(entry)).map(({ role }: never) => role)
    ).toEqual(['responsible', 'affected']);
  });

  it('does not route on a link accepted after the investigation began (no re-routing)', async () => {
    const accepted: Team = {
      ...team('billing', []),
      services: [
        {
          name: 'checkout',
          status: 'accepted',
          accepted: { by: 'Ana', via: 'ui', at: '2026-12-09T12:00:00.000Z' },
        },
      ],
    };

    const older = makeConversations({}, '2026-12-09T11:00:00.000Z');
    await applyOwnership({
      conversations: older,
      conversationId: 'c1',
      subjectServices: ['checkout'],
      teams: [accepted],
    });
    expect(older.patchMetadata.mock.calls[0][1]).toMatchObject({
      routing: 'owner_not_confirmed',
      suggested_owners: ['billing'],
    });
    expect(older.patchMetadata.mock.calls[0][1]).not.toHaveProperty('team', 'billing');

    const newer = makeConversations({}, '2026-12-09T13:00:00.000Z');
    await applyOwnership({
      conversations: newer,
      conversationId: 'c2',
      subjectServices: ['checkout'],
      teams: [accepted],
    });
    expect(newer.patchMetadata.mock.calls[0][1]).toMatchObject({ team: 'billing' });
  });

  it('does nothing when nothing changed', async () => {
    const conversations = makeConversations({});
    await applyOwnership({
      conversations,
      conversationId: 'c1',
      subjectServices: ['checkout'],
      teams,
      now,
    });
    const stored = conversations.patchMetadata.mock.calls[0][1];

    const again = makeConversations({ ...stored, team_status: 'confirmed' });
    const result = await applyOwnership({
      conversations: again,
      conversationId: 'c1',
      subjectServices: ['checkout'],
      teams,
      now: new Date('2026-12-10T10:00:00.000Z'),
    });

    expect(result.changed).toBe(false);
    expect(again.patchMetadata).not.toHaveBeenCalled();
  });

  it('clears an automatic team whose service lost its owner, only when asked', async () => {
    const meta = { services: ['checkout'], team: 'payments', team_status: 'confirmed' };

    const kept = makeConversations(meta);
    await applyOwnership({
      conversations: kept,
      conversationId: 'c1',
      subjectServices: ['checkout'],
      teams: [],
    });
    expect(kept.patchMetadata.mock.calls[0]?.[1] ?? {}).not.toHaveProperty('team');

    const cleared = makeConversations(meta);
    await applyOwnership({
      conversations: cleared,
      conversationId: 'c1',
      subjectServices: ['checkout'],
      teams: [],
      clearWhenUnowned: true,
    });
    expect(cleared.patchMetadata.mock.calls[0][1]).toMatchObject({
      team: '',
      team_status: 'confirmed',
      team_source: '',
      teams: [],
      routing: 'not_recorded',
    });
  });
});
