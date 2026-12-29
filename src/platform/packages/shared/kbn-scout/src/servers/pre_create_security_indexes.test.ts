/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutServerConfig } from '../types';
import { Config } from './configs/config';
import { shouldPreCreateSecurityIndexes } from './pre_create_security_indexes';

jest.mock('../common', () => ({
  createSamlSessionManager: jest.fn(),
  ScoutLogger: jest.fn(),
}));

const createConfig = (overrides: Partial<ScoutServerConfig> = {}) =>
  new Config({
    servers: {
      elasticsearch: {
        protocol: 'http',
        hostname: 'localhost',
        port: 9220,
        username: 'kibana_system',
        password: 'changeme',
      },
      kibana: {
        protocol: 'http',
        hostname: 'localhost',
        port: 5620,
        username: 'elastic',
        password: 'changeme',
      },
    },
    dockerServers: {},
    esTestCluster: { from: 'snapshot', files: [], serverArgs: [], ssl: false },
    kbnTestServer: { buildArgs: [], env: {}, sourceArgs: [], serverArgs: [] },
    ...overrides,
  });

describe('shouldPreCreateSecurityIndexes', () => {
  it('pre-creates the security indexes for a regular config', () => {
    expect(shouldPreCreateSecurityIndexes(createConfig())).toBe(true);
  });

  it('skips the pre-creation when Kibana is held in the preboot stage', () => {
    expect(shouldPreCreateSecurityIndexes(createConfig({ prebootOnly: true }))).toBe(false);
  });

  it('skips the pre-creation when the config set asks for it', () => {
    expect(
      shouldPreCreateSecurityIndexes(createConfig({ skipSecurityIndexPreCreation: true }))
    ).toBe(false);
  });

  it('defaults skipSecurityIndexPreCreation to false', () => {
    expect(createConfig().get('skipSecurityIndexPreCreation')).toBe(false);
  });
});
