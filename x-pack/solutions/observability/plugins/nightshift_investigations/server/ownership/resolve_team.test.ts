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
  const makeConversations = (metadata: Record<string, unknown>) => ({
    get: jest.fn().mockResolvedValue({ metadata }),
    patchMetadata: jest.fn().mockResolvedValue({}),
  });
  const teams = [team('payments', [['checkout', 'confirmed']])];

  it('records the services and the resolved team', async () => {
    const conversations = makeConversations({});

    const result = await applyOwnership({
      conversations,
      conversationId: 'c1',
      services: ['Checkout'],
      teams,
    });

    expect(result).toMatchObject({ changed: true, team: 'payments' });
    expect(conversations.patchMetadata).toHaveBeenCalledWith('c1', {
      services: ['checkout'],
      team: 'payments',
      team_status: 'confirmed',
      team_source: 'checkout is owned by PAYMENTS',
      teams: ['payments'],
    });
  });

  it('never changes a team a person chose, but still records the services', async () => {
    const conversations = makeConversations({ team: 'platform', team_set_by_person: true });

    const result = await applyOwnership({
      conversations,
      conversationId: 'c1',
      services: ['checkout'],
      teams,
    });

    expect(result).toMatchObject({ changed: true, skippedPersonSet: true });
    expect(conversations.patchMetadata).toHaveBeenCalledWith('c1', { services: ['checkout'] });
  });

  it('assigns every owning team, but not one a person removed', async () => {
    const conversations = makeConversations({ removed_teams: ['cart-team'] });

    await applyOwnership({
      conversations,
      conversationId: 'c1',
      services: ['checkout', 'shipping', 'cart'],
      teams: [
        ...teams,
        team('logistics', [['shipping', 'suggested']]),
        team('cart-team', [['cart', 'suggested']]),
      ],
    });

    expect(conversations.patchMetadata).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({
        team: 'payments',
        team_status: 'confirmed',
        teams: ['payments', 'logistics'],
      })
    );
    expect(conversations.patchMetadata.mock.calls[0][1]).not.toHaveProperty('team_suggestions');
  });

  it('re-assigns when the owner of a service changes', async () => {
    const conversations = makeConversations({
      services: ['checkout'],
      team: 'payments',
      teams: ['payments'],
      team_source: 'checkout is owned by PAYMENTS',
    });

    await applyOwnership({
      conversations,
      conversationId: 'c1',
      services: [],
      teams: [team('billing', [['checkout', 'confirmed']])],
    });

    expect(conversations.patchMetadata).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({ team: 'billing', teams: ['billing'] })
    );
  });

  it('keeps the alerted service first and does nothing when nothing changed', async () => {
    const conversations = makeConversations({
      services: ['checkout', 'cart'],
      team: 'payments',
      teams: ['payments'],
      team_status: 'confirmed',
      team_source: 'checkout is owned by PAYMENTS',
    });

    const result = await applyOwnership({
      conversations,
      conversationId: 'c1',
      services: ['checkout'],
      teams,
    });

    expect(result.changed).toBe(false);
    expect(conversations.patchMetadata).not.toHaveBeenCalled();
  });

  it('clears an automatic team whose service lost its owner, only when asked', async () => {
    const meta = { services: ['checkout'], team: 'payments', team_status: 'confirmed' };

    const kept = makeConversations(meta);
    await applyOwnership({ conversations: kept, conversationId: 'c1', services: [], teams: [] });
    expect(kept.patchMetadata).not.toHaveBeenCalled();

    const cleared = makeConversations(meta);
    await applyOwnership({
      conversations: cleared,
      conversationId: 'c1',
      services: [],
      teams: [],
      clearWhenUnowned: true,
    });
    expect(cleared.patchMetadata).toHaveBeenCalledWith('c1', {
      team: '',
      team_status: 'confirmed',
      team_source: '',
      teams: [],
    });
  });
});
