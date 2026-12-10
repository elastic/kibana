/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ASK_LIST_MAX,
  askGiveContext,
  askMissingForService,
  askOwnersForServices,
  missingForService,
  missingForTeam,
} from './ask_missing';

describe('ask_missing', () => {
  it('a service misses owner, kind and telemetry names', () => {
    expect(missingForService({})).toEqual(['owner', 'kind', 'telemetry names']);
    expect(
      missingForService({
        owner: { team: 't', name: 'T', status: 'accepted' },
        kind: 'service',
        telemetry_names: ['x'],
      })
    ).toEqual([]);
  });

  it('a team misses its contacts and, with none, its services', () => {
    expect(missingForTeam({ services: [{ name: 'a', status: 'dismissed' }] })).toEqual([
      'Slack',
      'email',
      'PagerDuty',
      'fallback team',
      'services',
    ]);
  });

  it('the service draft names it, what is missing, where it was seen, and asks only to suggest', () => {
    expect(askMissingForService('accounting', ['owner', 'kind'], ['Rootly'])).toBe(
      'Suggest the missing details for the service accounting: owner, kind. It was seen in Rootly. ' +
        'Check Rootly, PagerDuty, GitHub, Slack and the data (service.name). ' +
        "Only suggest, with the source for each; don't change anything."
    );
  });

  it('a list shortcut names at most 25', () => {
    const names = Array.from({ length: 30 }, (_, i) => `svc-${i}`);
    const message = askOwnersForServices(names);
    expect(message).toContain(`these ${ASK_LIST_MAX} services`);
    expect(message).toContain('svc-24');
    expect(message).not.toContain('svc-25,');
    expect(message).toContain('and 5 more');
  });

  it('Manage prompts are exactly one plain sentence per page', () => {
    expect(askGiveContext('context')).toBe('Help me manage my context');
    expect(askGiveContext('teams')).toBe('Help me manage my teams');
    expect(askGiveContext('services')).toBe('Help me manage my services');
  });
});
