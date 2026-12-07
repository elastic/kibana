/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Team } from '../../common/ownership';
import { applyOwnership } from './apply_ownership';
import { resolveTeam, suggestTeams } from './resolve_team';

const team = (
  slug: string,
  services: Array<[string, 'confirmed' | 'suggested', string?]>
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
  it('uses the confirmed owner of the alerted service', () => {
    const resolved = resolveTeam({
      services: ['Checkout'],
      teams: [team('payments', [['checkout', 'confirmed']])],
    });

    expect(resolved).toMatchObject({ team: 'payments', status: 'confirmed' });
    expect(resolved?.source).toContain('Checkout is owned by PAYMENTS (confirmed)');
  });

  it('prefers a confirmed owner of a later service over a suggested owner of the first', () => {
    expect(
      resolveTeam({
        services: ['a', 'b'],
        teams: [team('x', [['a', 'suggested']]), team('y', [['b', 'confirmed']])],
      })
    ).toMatchObject({ team: 'y', status: 'confirmed' });
  });

  it('marks a suggested owner as suggested and names the other candidates', () => {
    const resolved = resolveTeam({
      services: ['fleet-server'],
      teams: [
        team('streams', [['fleet-server', 'suggested', 'GitHub']]),
        team('agent', [['fleet-server', 'suggested']]),
      ],
    });

    expect(resolved).toMatchObject({ team: 'streams', status: 'suggested' });
    expect(resolved?.source).toContain('suggested from GitHub');
    expect(resolved?.source).toContain('also suggested: AGENT');
  });

  it('gives no team for a service nobody owns', () => {
    expect(resolveTeam({ services: ['mystery'], teams: [team('x', [['a', 'confirmed']])] })).toBe(
      undefined
    );
  });
});

describe('suggestTeams', () => {
  it('offers every owning team, confirmed owners first, then in service order', () => {
    expect(
      suggestTeams({
        services: ['checkout', 'shipping', 'cart'],
        teams: [
          team('cart-team', [['cart', 'suggested']]),
          team('logistics', [['shipping', 'confirmed']]),
          team('payments', [['checkout', 'suggested']]),
          team('unrelated', [['email', 'confirmed']]),
        ],
      })
    ).toEqual(['logistics', 'payments', 'cart-team']);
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
      team_source: 'checkout is owned by PAYMENTS (confirmed)',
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
    expect(conversations.patchMetadata).toHaveBeenCalledWith('c1', {
      services: ['checkout'],
      team_suggestions: ['payments'],
    });
  });

  it('suggests every other owning team, but not the main team or dismissed ones', async () => {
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
      expect.objectContaining({ team: 'payments', team_suggestions: ['logistics'] })
    );
  });

  it('keeps the alerted service first and does nothing when nothing changed', async () => {
    const conversations = makeConversations({
      services: ['checkout', 'cart'],
      team: 'payments',
      team_status: 'confirmed',
      team_source: 'checkout is owned by PAYMENTS (confirmed)',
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
      team_status: 'suggested',
      team_source: '',
    });
  });
});
