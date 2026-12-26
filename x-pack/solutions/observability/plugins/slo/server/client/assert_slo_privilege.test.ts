/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import { SecurityException } from '../errors';
import { assertSloPrivilege } from './assert_slo_privilege';

describe('assertSloPrivilege', () => {
  const request = httpServerMock.createKibanaRequest();

  const setup = ({ useRbac, authorized }: { useRbac: boolean; authorized: boolean }) => {
    const { authz } = securityMock.createSetup();
    authz.mode.useRbacForRequest.mockReturnValue(useRbac);
    jest.mocked(authz.actions.api.get).mockImplementation((operation) => `api:${operation}`);
    const atSpace = jest.fn().mockResolvedValue({
      hasAllRequested: authorized,
      username: 'user',
      privileges: {
        kibana: [{ privilege: 'api:slo_write', authorized }],
        elasticsearch: { cluster: [], index: {} },
      },
    });
    authz.checkPrivilegesWithRequest.mockReturnValue({ atSpace });
    return { authz, atSpace };
  };

  it('allows the request when security is not available', async () => {
    await expect(
      assertSloPrivilege({ authz: undefined, request, spaceId: 'default', privilege: 'slo_write' })
    ).resolves.toBeUndefined();
  });

  it('allows the request when RBAC does not apply to it', async () => {
    const { authz, atSpace } = setup({ useRbac: false, authorized: false });

    await expect(
      assertSloPrivilege({ authz, request, spaceId: 'default', privilege: 'slo_write' })
    ).resolves.toBeUndefined();
    expect(atSpace).not.toHaveBeenCalled();
  });

  it('allows the request when the route already authorized the privilege', async () => {
    const { authz, atSpace } = setup({ useRbac: true, authorized: false });
    const authorizedRequest = httpServerMock.createKibanaRequest({
      kibanaRequestState: {
        requestId: '123',
        requestUuid: '123',
        startTime: 0,
        authzResult: { slo_write: true },
      },
    });

    await expect(
      assertSloPrivilege({
        authz,
        request: authorizedRequest,
        spaceId: 'default',
        privilege: 'slo_write',
      })
    ).resolves.toBeUndefined();
    expect(atSpace).not.toHaveBeenCalled();
  });

  it('checks the privilege when the route authorized a different one', async () => {
    const { authz, atSpace } = setup({ useRbac: true, authorized: true });
    const readRequest = httpServerMock.createKibanaRequest({
      kibanaRequestState: {
        requestId: '123',
        requestUuid: '123',
        startTime: 0,
        authzResult: { slo_read: true },
      },
    });

    await expect(
      assertSloPrivilege({
        authz,
        request: readRequest,
        spaceId: 'default',
        privilege: 'slo_write',
      })
    ).resolves.toBeUndefined();
    expect(atSpace).toHaveBeenCalledWith('default', { kibana: ['api:slo_write'] });
  });

  it('checks the requested privilege in the given space', async () => {
    const { authz, atSpace } = setup({ useRbac: true, authorized: true });

    await expect(
      assertSloPrivilege({ authz, request, spaceId: 'my-space', privilege: 'slo_read' })
    ).resolves.toBeUndefined();
    expect(authz.checkPrivilegesWithRequest).toHaveBeenCalledWith(request);
    expect(atSpace).toHaveBeenCalledWith('my-space', { kibana: ['api:slo_read'] });
  });

  it('rejects a user without the requested privilege', async () => {
    const { authz } = setup({ useRbac: true, authorized: false });

    const assertion = assertSloPrivilege({
      authz,
      request,
      spaceId: 'my-space',
      privilege: 'slo_write',
    });

    await expect(assertion).rejects.toBeInstanceOf(SecurityException);
    await expect(assertion).rejects.toThrow(
      'Missing the [slo_write] privilege for SLOs in space [my-space]'
    );
  });
});
