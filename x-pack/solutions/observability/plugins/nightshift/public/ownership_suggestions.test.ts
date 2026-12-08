/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { pendingOwnershipSuggestions } from './ownership_suggestions';

const team = (overrides: Record<string, unknown> = {}) =>
  ({
    slug: 'checkout',
    name: 'Checkout',
    status: 'confirmed',
    slack_channel: '#checkout-alerts',
    services: [],
    suggestions: [
      {
        id: 's1',
        field: 'slack_channel',
        value: '#checkout-oncall',
        source: 'nightshift-agent',
        evidence: 'Escalation used #checkout-oncall',
        seen_at: 'x',
      },
    ],
    ...overrides,
  }) as never;

const service = {
  name: 'payments-api',
  status: 'confirmed',
  owner: { team: 'checkout', name: 'Checkout', status: 'confirmed' },
  suggestions: [{ id: 's2', field: 'owner', value: 'Payments', source: 'Rootly', seen_at: 'x' }],
} as never;

describe('pendingOwnershipSuggestions', () => {
  it('turns a field suggestion into both values, its evidence and the accept and dismiss calls', async () => {
    const decide = jest.fn().mockResolvedValue(undefined);
    const [one] = pendingOwnershipSuggestions({
      teams: [team()],
      services: [],
      scope: { teams: ['checkout'], services: [] },
      decide,
    });

    expect(one).toMatchObject({
      subject: 'checkout',
      field: 'Slack',
      current: '#checkout-alerts',
      suggested: '#checkout-oncall',
      source: 'nightshift-agent',
      evidence: 'Escalation used #checkout-oncall',
    });
    await one.accept();
    await one.keepCurrent();
    expect(decide).toHaveBeenNthCalledWith(1, 'teams', 'checkout', 'accept', 's1');
    expect(decide).toHaveBeenNthCalledWith(2, 'teams', 'checkout', 'dismiss', 's1');
  });

  it('shows an owner move with the owner today and the owner seen, and calls the service routes', async () => {
    const decide = jest.fn().mockResolvedValue(undefined);
    const [move] = pendingOwnershipSuggestions({
      teams: [],
      services: [service],
      scope: { teams: [], services: ['Payments-API'] },
      decide,
    });

    expect(move).toMatchObject({
      subject: 'payments-api',
      current: 'Checkout',
      suggested: 'Payments',
    });
    await move.accept();
    expect(decide).toHaveBeenCalledWith('services', 'payments-api', 'accept', 's2');
  });

  it('leaves out teams and services the investigation is not about', () => {
    expect(
      pendingOwnershipSuggestions({
        teams: [team()],
        services: [service],
        scope: { teams: ['other'], services: ['cart'] },
        decide: jest.fn(),
      })
    ).toEqual([]);
  });
});
