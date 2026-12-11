/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { hasPartialReadAccess } from '../applications/get_partial_access';
import type { DigitalExperienceRouteHandlerResources } from '../create_digital_experience_server_route';
import { isMobilePartialRead } from './partial_read';

jest.mock('../applications/get_partial_access');

const mockedHasPartialReadAccess = jest.mocked(hasPartialReadAccess);

describe('isMobilePartialRead', () => {
  const asCurrentUser = {};
  const asInternalUser = {};
  const context = {
    core: Promise.resolve({ elasticsearch: { client: { asCurrentUser, asInternalUser } } }),
  } as unknown as DigitalExperienceRouteHandlerResources['context'];
  const request = {
    events: { aborted$: { subscribe: jest.fn() } },
  } as unknown as DigitalExperienceRouteHandlerResources['request'];

  beforeEach(() => {
    mockedHasPartialReadAccess.mockReset();
  });

  it('checks the indices it is given', async () => {
    mockedHasPartialReadAccess.mockResolvedValue(true);
    const indices = [
      'digital-experience-sessions-mobile-*',
      'digital-experience-sessions-crashes-mobile-*',
    ];

    const isPartial = await isMobilePartialRead({
      context,
      request,
      logger: loggerMock.create(),
      indices,
    });

    expect(isPartial).toBe(true);
    const [{ esClient, internalEsClient, getIndices }] = mockedHasPartialReadAccess.mock.calls[0];
    expect(esClient).toBe(asCurrentUser);
    expect(internalEsClient).toBe(asInternalUser);
    expect(await getIndices()).toEqual(indices);
  });
});
