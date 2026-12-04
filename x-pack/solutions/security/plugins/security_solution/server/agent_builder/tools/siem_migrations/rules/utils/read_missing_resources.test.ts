/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import type { SelfClient } from '../../../../../common/self_client/self_client';
import { readMissingResources } from './read_missing_resources';

describe('readMissingResources', () => {
  const request = httpServerMock.createKibanaRequest();
  let callSelfClient: jest.MockedFunction<SelfClient>;

  beforeEach(() => {
    callSelfClient = jest.fn();
  });

  it('should return the missing resources when the read succeeds', async () => {
    const missing = [{ type: 'lookup', name: 'Blocked IPs' }];
    callSelfClient.mockResolvedValueOnce({ ok: true, status: 200, body: missing });

    const result = await readMissingResources(callSelfClient, request, 'm1');

    expect(callSelfClient).toHaveBeenCalledWith(
      request,
      '/internal/siem_migrations/rules/m1/resources/missing',
      { method: 'GET' }
    );
    expect(result).toEqual(missing);
  });

  it('should return an empty list when the read succeeds with an empty body', async () => {
    callSelfClient.mockResolvedValueOnce({ ok: true, status: 204, body: undefined });

    const result = await readMissingResources(callSelfClient, request, 'm1');

    expect(result).toEqual([]);
  });

  it('should return undefined when the read fails', async () => {
    callSelfClient.mockResolvedValueOnce({ ok: false, status: 500, message: 'boom' });

    const result = await readMissingResources(callSelfClient, request, 'm1');

    expect(result).toBeUndefined();
  });

  it('should encode the migration id in the request path', async () => {
    callSelfClient.mockResolvedValueOnce({ ok: true, status: 200, body: [] });

    await readMissingResources(callSelfClient, request, 'id with/special?chars');

    expect(callSelfClient).toHaveBeenCalledWith(
      request,
      '/internal/siem_migrations/rules/id%20with%2Fspecial%3Fchars/resources/missing',
      { method: 'GET' }
    );
  });
});
