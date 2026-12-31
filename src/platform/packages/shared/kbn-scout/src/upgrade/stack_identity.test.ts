/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutTestConfig } from '../types';
import { assertUpgradeHappened, readStackIdentity, type StackIdentity } from './stack_identity';

const testConfig = {
  hosts: { kibana: 'http://localhost:5620', elasticsearch: 'http://localhost:9220' },
  auth: { username: 'elastic', password: 'changeme' },
} as ScoutTestConfig;

const before: StackIdentity = {
  kibanaVersion: '8.19.26',
  esVersion: '8.19.26',
  esClusterUuid: 'cluster-1',
};
const after: StackIdentity = {
  kibanaVersion: '9.7.0',
  esVersion: '9.7.0',
  esClusterUuid: 'cluster-1',
};

describe('readStackIdentity', () => {
  const mockStack = () =>
    jest
      .spyOn(global, 'fetch')
      .mockImplementation(async (input) =>
        String(input).endsWith('/api/status')
          ? new Response(JSON.stringify({ version: { number: '9.7.0' } }))
          : new Response(
              JSON.stringify({ cluster_uuid: 'cluster-1', version: { number: '9.7.0' } })
            )
      );

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('asks Kibana and Elasticsearch', async () => {
    const fetchMock = mockStack();

    await expect(readStackIdentity(testConfig)).resolves.toEqual(after);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not ask Kibana again when a status response already gave its version', async () => {
    const fetchMock = mockStack();

    await expect(readStackIdentity(testConfig, { kibanaVersion: '9.6.1' })).resolves.toEqual({
      ...after,
      kibanaVersion: '9.6.1',
    });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['http://localhost:9220/']);
  });
});

describe('assertUpgradeHappened', () => {
  it('accepts a newer version on the same cluster', () => {
    expect(() => assertUpgradeHappened(before, after)).not.toThrow();
  });

  it('rejects another cluster, which means the old data was not used', () => {
    expect(() => assertUpgradeHappened(before, { ...after, esClusterUuid: 'cluster-2' })).toThrow(
      /Not the same Elasticsearch cluster/
    );
  });

  it('rejects a Kibana that did not change version', () => {
    expect(() =>
      assertUpgradeHappened(before, { ...after, kibanaVersion: before.kibanaVersion })
    ).toThrow(/Kibana is still on 8.19.26/);
  });

  it('rejects an Elasticsearch that did not change version', () => {
    expect(() => assertUpgradeHappened(before, { ...after, esVersion: before.esVersion })).toThrow(
      /Elasticsearch is still on 8.19.26/
    );
  });
});
