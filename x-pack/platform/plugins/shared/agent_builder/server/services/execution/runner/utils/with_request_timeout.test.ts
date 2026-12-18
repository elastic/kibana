/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { withRequestTimeout } from './with_request_timeout';

describe('withRequestTimeout', () => {
  it('returns the client unchanged when no timeout is set', () => {
    const client = elasticsearchServiceMock.createScopedClusterClient();

    expect(withRequestTimeout(client, undefined)).toBe(client);
    expect(client.asInternalUser.child).not.toHaveBeenCalled();
  });

  it('creates child clients with the request timeout', () => {
    const client = elasticsearchServiceMock.createScopedClusterClient();

    const wrapped = withRequestTimeout(client, 180_000);

    expect(wrapped).not.toBe(client);
    expect(client.asInternalUser.child).toHaveBeenCalledWith({ requestTimeout: 180_000 });
    expect(client.asCurrentUser.child).not.toHaveBeenCalled();

    expect(wrapped.asCurrentUser).toBe(client.asCurrentUser.child.mock.results[0].value);
    expect(client.asCurrentUser.child).toHaveBeenCalledWith({ requestTimeout: 180_000 });
    expect(wrapped.asSecondaryAuthUser).toBe(
      client.asSecondaryAuthUser.child.mock.results[0].value
    );
    expect(client.asSecondaryAuthUser.child).toHaveBeenCalledWith({ requestTimeout: 180_000 });
  });

  it('reuses the same child client across accesses', () => {
    const client = elasticsearchServiceMock.createScopedClusterClient();

    const wrapped = withRequestTimeout(client, 180_000);

    expect(wrapped.asCurrentUser).toBe(wrapped.asCurrentUser);
    expect(client.asCurrentUser.child).toHaveBeenCalledTimes(1);
  });
});
