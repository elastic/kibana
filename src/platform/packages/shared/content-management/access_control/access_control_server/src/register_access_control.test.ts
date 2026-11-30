/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CoreSetup } from '@kbn/core/server';
import { httpServerMock, httpServiceMock } from '@kbn/core-http-server-mocks';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';

import { registerAccessControl } from './register_access_control';

const getIsEnabledHandler = async (
  getStartServices: () => Promise<{ security?: SecurityPluginStart }>
) => {
  const router = httpServiceMock.createRouter();
  await registerAccessControl({
    http: { createRouter: () => router } as unknown as CoreSetup['http'],
    getStartServices,
  });

  const call = router.get.mock.calls.find(
    ([route]) => route.path === '/internal/access_control/is_enabled'
  );
  if (!call) {
    throw new Error('is_enabled route was not registered');
  }
  return call[1];
};

const runIsEnabled = async (security: SecurityPluginStart | undefined) => {
  const handler = await getIsEnabledHandler(async () => ({ security }));
  const request = httpServerMock.createKibanaRequest();
  const response = httpServerMock.createResponseFactory();
  await handler({} as never, request, response);
  return { request, response, security };
};

describe('/internal/access_control/is_enabled', () => {
  it('returns false when the security plugin is not available', async () => {
    const { response } = await runIsEnabled(undefined);

    expect(response.ok).toHaveBeenCalledWith({
      body: { isAccessControlEnabled: false },
    });
  });

  it('returns false when RBAC does not apply to the request', async () => {
    const useRbacForRequest = jest.fn().mockReturnValue(false);
    const security = {
      authz: { mode: { useRbacForRequest } },
    } as unknown as SecurityPluginStart;

    const { request, response } = await runIsEnabled(security);

    expect(useRbacForRequest).toHaveBeenCalledWith(request);
    expect(response.ok).toHaveBeenCalledWith({
      body: { isAccessControlEnabled: false },
    });
  });

  it('returns true when RBAC applies to the request', async () => {
    const useRbacForRequest = jest.fn().mockReturnValue(true);
    const security = {
      authz: { mode: { useRbacForRequest } },
    } as unknown as SecurityPluginStart;

    const { request, response } = await runIsEnabled(security);

    expect(useRbacForRequest).toHaveBeenCalledWith(request);
    expect(response.ok).toHaveBeenCalledWith({
      body: { isAccessControlEnabled: true },
    });
  });
});
