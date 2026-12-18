/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getConnectionNodeId } from './get_connection_node_id';

describe('getConnectionNodeId', () => {
  it('returns fixed SHA-256 IDs', () => {
    expect(getConnectionNodeId({ serviceName: 'opbeans-java' })).toBe(
      'aad0a9edd6f45080a18b9a44435ed4cc04429279701bf2f4d7d8084c895fe2f0'
    );
    expect(getConnectionNodeId({ dependencyName: 'postgresql' })).toBe(
      '91f76e236f51928be71ada347fb4adaf8eeefbbeb31638d2ab36342e231b213e'
    );
  });

  it('keeps a service and a dependency with the same name apart', () => {
    expect(getConnectionNodeId({ serviceName: 'redis' })).not.toBe(
      getConnectionNodeId({ dependencyName: 'redis' })
    );
  });
});
