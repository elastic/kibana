/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import type { APMRouteHandlerResources } from '../../apm_routes/register_apm_server_routes';
import { assertDeploymentWideTailSamplingWrite } from './tail_sampling_authz';

const resourcesWith = ({ rbac, hasAllRequested }: { rbac: boolean; hasAllRequested: boolean }) => {
  const request = httpServerMock.createKibanaRequest();
  const globally = jest.fn().mockResolvedValue({ hasAllRequested });
  const authz = {
    mode: { useRbacForRequest: () => rbac },
    actions: { api: { get: (operation: string) => `api:${operation}` } },
    checkPrivilegesWithRequest: jest.fn(() => ({ globally })),
  };
  const resources = {
    request,
    plugins: { security: { start: async () => ({ authz }) } },
  } as unknown as Pick<APMRouteHandlerResources, 'plugins' | 'request'>;
  return { resources, authz, globally, request };
};

describe('assertDeploymentWideTailSamplingWrite', () => {
  it('allows users with APM settings write access in all spaces', async () => {
    const { resources, authz, globally, request } = resourcesWith({
      rbac: true,
      hasAllRequested: true,
    });

    await expect(assertDeploymentWideTailSamplingWrite(resources)).resolves.toBeUndefined();
    expect(authz.checkPrivilegesWithRequest).toHaveBeenCalledWith(request);
    expect(globally).toHaveBeenCalledWith({ kibana: ['api:apm', 'api:apm_settings_write'] });
  });

  it('rejects users without APM settings write access in every space', async () => {
    const { resources } = resourcesWith({ rbac: true, hasAllRequested: false });

    await expect(assertDeploymentWideTailSamplingWrite(resources)).rejects.toMatchObject({
      output: { statusCode: 403 },
    });
  });

  it('skips the check when RBAC does not apply or security is disabled', async () => {
    const { resources, globally, request } = resourcesWith({ rbac: false, hasAllRequested: false });

    await expect(assertDeploymentWideTailSamplingWrite(resources)).resolves.toBeUndefined();
    await expect(
      assertDeploymentWideTailSamplingWrite({
        request,
        plugins: {},
      } as unknown as Pick<APMRouteHandlerResources, 'plugins' | 'request'>)
    ).resolves.toBeUndefined();
    expect(globally).not.toHaveBeenCalled();
  });
});
