/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import sinon from 'sinon';
import { getFindFilter } from './get_find_filter';

let clock: sinon.SinonFakeTimers;
describe('getFindFilter', () => {
  beforeAll(() => {
    clock = sinon.useFakeTimers(new Date('2021-01-01T12:00:00.000Z'));
  });
  afterAll(() => clock.restore());
  beforeEach(() => {
    jest.clearAllMocks();
    clock.reset();
  });

  test('should build find filter with delay', () => {
    expect(
      getFindFilter({
        removalDelay: '1h',
        savedObjectType: 'api_key_pending_invalidation',
      })
    ).toEqual(`api_key_pending_invalidation.attributes.createdAt <= "2021-01-01T11:00:00.000Z"`);
  });
});
