/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ToolingLog } from '@kbn/tooling-log';
import { createSamlSessionManager } from '../common';
import { Config } from './configs/config';
import { preCreateSecurityIndexesViaSamlAuth } from './pre_create_security_indexes';

jest.mock('../common', () => ({
  createSamlSessionManager: jest.fn(),
  ScoutLogger: jest.fn(),
}));

const createSamlSessionManagerMock = createSamlSessionManager as jest.MockedFunction<
  typeof createSamlSessionManager
>;

const createConfig = (esServerArgs: string[]): Config =>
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
    esTestCluster: {
      from: 'snapshot',
      files: [],
      serverArgs: esServerArgs,
      ssl: false,
    },
    kbnTestServer: {
      buildArgs: [],
      env: {},
      sourceArgs: [],
      serverArgs: [],
    },
  });

describe('preCreateSecurityIndexesViaSamlAuth', () => {
  const log = new ToolingLog();
  const getInteractiveUserSessionCookieWithRoleScope = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    getInteractiveUserSessionCookieWithRoleScope.mockResolvedValue('sid=cookie');
    createSamlSessionManagerMock.mockReturnValue({
      getInteractiveUserSessionCookieWithRoleScope,
    } as unknown as ReturnType<typeof createSamlSessionManager>);
  });

  it('logs in through SAML as admin when Elasticsearch security is not configured explicitly', async () => {
    await preCreateSecurityIndexesViaSamlAuth(createConfig(['path.repo=/tmp/']), log);

    expect(createSamlSessionManagerMock).toHaveBeenCalledTimes(1);
    expect(getInteractiveUserSessionCookieWithRoleScope).toHaveBeenCalledWith('admin');
  });

  it('logs in through SAML as admin when Elasticsearch security is enabled', async () => {
    await preCreateSecurityIndexesViaSamlAuth(createConfig(['xpack.security.enabled=true']), log);

    expect(createSamlSessionManagerMock).toHaveBeenCalledTimes(1);
    expect(getInteractiveUserSessionCookieWithRoleScope).toHaveBeenCalledWith('admin');
  });

  it('skips the SAML login when Elasticsearch security is disabled', async () => {
    await preCreateSecurityIndexesViaSamlAuth(createConfig(['xpack.security.enabled=false']), log);

    expect(createSamlSessionManagerMock).not.toHaveBeenCalled();
    expect(getInteractiveUserSessionCookieWithRoleScope).not.toHaveBeenCalled();
  });

  it('uses the last value when Elasticsearch security is set more than once', async () => {
    await preCreateSecurityIndexesViaSamlAuth(
      createConfig(['xpack.security.enabled=false', 'xpack.security.enabled=true']),
      log
    );

    expect(getInteractiveUserSessionCookieWithRoleScope).toHaveBeenCalledWith('admin');
  });
});
