/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { countThingsToConfirm, readRememberedTeam, writeRememberedTeam } from './home_team';

describe('remembered team', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    window.localStorage.clear();
  });

  it('reads back what was written, and forgets on undefined', () => {
    writeRememberedTeam('checkout');
    expect(readRememberedTeam()).toBe('checkout');

    writeRememberedTeam(undefined);
    expect(readRememberedTeam()).toBeUndefined();
  });

  it('does not throw when the browser refuses storage', () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });

    expect(() => writeRememberedTeam('checkout')).not.toThrow();
    expect(readRememberedTeam()).toBeUndefined();
  });
});

describe('countThingsToConfirm', () => {
  it('counts suggested services and reported values, and is zero without a team', () => {
    expect(
      countThingsToConfirm({
        services: [
          { name: 'cart', status: 'suggested' },
          { name: 'checkout', status: 'confirmed' },
        ],
        suggestions: [
          { id: '1', field: 'slack_channel', value: '#a', source: 'x', seen_at: '2026-12-01' },
        ],
      } as never)
    ).toBe(2);
    expect(countThingsToConfirm(undefined)).toBe(0);
  });
});
