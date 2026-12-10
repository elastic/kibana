/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { ObservationInput } from '../ownership/observe';
import { setupOwnership } from '../ownership/ownership_test_utils';
import { suggestOwnersByLocation } from './suggest_owners_by_location';

const request = { spaceId: 'default' } as never;
const logger = loggingSystemMock.createLogger();

const where = (namespace: string): ObservationInput['facts'] => ({
  locations: [{ cluster: 'prod', namespace }],
});

const owned = (name: string, team: string, namespace: string): ObservationInput[] => [
  { entity: 'service', name, field: 'owner', value: team, source: 'PagerDuty' },
  { entity: 'service', name, source: 'Data', facts: where(namespace) },
];

describe('suggestOwnersByLocation', () => {
  it('suggests the team most of the services in the same namespace belong to', async () => {
    const { client } = setupOwnership();
    await client.observeMany(request, [
      ...owned('cart', 'Payments', 'checkout'),
      ...owned('pay', 'Payments', 'checkout'),
      ...owned('tax', 'Payments', 'checkout'),
      { entity: 'service', name: 'quote', source: 'Data', facts: where('checkout') },
    ]);

    expect(await suggestOwnersByLocation({ ownership: client, request, logger })).toEqual({
      found: 1,
    });
    const quote = await client.getService(request, 'quote');
    expect(quote.owner).toMatchObject({ team: 'payments', status: 'suggested' });
    expect(quote.meta?.owner?.observation?.evidence).toContain('3 of 3 owned services');
  });

  it('says nothing when the neighbours disagree or there are too few', async () => {
    const { client } = setupOwnership();
    await client.observeMany(request, [
      ...owned('a', 'One', 'mixed'),
      ...owned('b', 'Two', 'mixed'),
      { entity: 'service', name: 'c', source: 'Data', facts: where('mixed') },
      ...owned('d', 'One', 'small'),
      { entity: 'service', name: 'e', source: 'Data', facts: where('small') },
    ]);

    expect(await suggestOwnersByLocation({ ownership: client, request, logger })).toEqual({
      found: 0,
    });
  });
});
