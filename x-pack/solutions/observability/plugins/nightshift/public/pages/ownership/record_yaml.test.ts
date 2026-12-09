/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OwnershipTeam, ServiceRecord } from '@kbn/nightshift-investigations-plugin/common';
import { serviceYaml, teamYaml } from './record_yaml';

describe('record YAML', () => {
  it('writes a team with only what is set', () => {
    const team: OwnershipTeam = {
      slug: 'checkout',
      name: 'Checkout',
      status: 'accepted',
      aliases: ['Checkout Squad', 'team-checkout'],
      history: [],
      slack_channel: '#checkout',
      services: [],
    };
    expect(teamYaml(team)).toBe(
      [
        'name: "Checkout"',
        'aliases:',
        '  - "Checkout Squad"',
        '  - "team-checkout"',
        'slack_channel: "#checkout"',
      ].join('\n')
    );
  });

  it('writes a service with its owner team, kind and telemetry names', () => {
    const service = {
      id: 'cart',
      name: 'cart',
      status: 'accepted',
      kind: 'service',
      owner: { team: 'checkout', name: 'Checkout', status: 'accepted' },
      telemetry_names: ['cart', 'cart-api'],
    } as ServiceRecord;
    expect(serviceYaml(service)).toBe(
      [
        'name: "cart"',
        'owner: "checkout"',
        'kind: "service"',
        'telemetry_names:',
        '  - "cart"',
        '  - "cart-api"',
      ].join('\n')
    );
  });
});
