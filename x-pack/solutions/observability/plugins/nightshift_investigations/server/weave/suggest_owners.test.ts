/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { setupOwnership } from '../ownership/ownership_test_utils';
import { suggestOwnersFromRecords } from './suggest_owners';

const request = { spaceId: 'default' } as never;
const logger = loggingSystemMock.createLogger();

describe('suggestOwnersFromRecords', () => {
  it('suggests the owner of the PagerDuty service whose name ends with the service', async () => {
    const { client } = setupOwnership();
    await client.importTeams(request, [
      {
        name: 'Fulfillment',
        services: ['astroshop-shipping'],
        source: 'PagerDuty',
        evidence: 'PagerDuty team: Fulfillment https://elastic.pagerduty.com/teams/P1',
      },
    ]);
    await client.observeMany(request, [{ entity: 'service', name: 'shipping', source: 'Data' }]);

    expect(await suggestOwnersFromRecords({ ownership: client, request, logger })).toEqual({
      found: 1,
    });
    const service = await client.getService(request, 'shipping');
    expect(service.owner).toMatchObject({ team: 'fulfillment', status: 'suggested' });
    expect(service.meta?.owner?.observation).toMatchObject({
      source: 'PagerDuty',
      evidence_source: 'pagerduty',
      url: 'https://elastic.pagerduty.com/teams/P1',
    });
  });

  it('says nothing when two teams match equally well', async () => {
    const { client } = setupOwnership();
    await client.importTeams(request, [
      { name: 'A', services: ['a-shipping'], source: 'PagerDuty' },
      { name: 'B', services: ['b-shipping'], source: 'PagerDuty' },
    ]);
    await client.observeMany(request, [{ entity: 'service', name: 'shipping', source: 'Data' }]);
    expect(await suggestOwnersFromRecords({ ownership: client, request, logger })).toEqual({
      found: 0,
    });
  });

  it('ignores environment words in the record name', async () => {
    const { client } = setupOwnership();
    await client.importTeams(request, [
      { name: 'Payments', services: ['checkout-service-prod'], source: 'Rootly' },
    ]);
    await client.observeMany(request, [{ entity: 'service', name: 'checkout', source: 'Data' }]);
    expect(await suggestOwnersFromRecords({ ownership: client, request, logger })).toEqual({
      found: 1,
    });
  });
});
