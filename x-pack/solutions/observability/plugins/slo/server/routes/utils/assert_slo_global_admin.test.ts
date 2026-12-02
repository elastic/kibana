/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import { SecurityException } from '../../errors';
import { assertSloGlobalAdmin } from './assert_slo_global_admin';

const SLI_INDEX_PATTERN = '.slo-observability.sli-*';
const ALL_SPACES_MESSAGE = 'Global SLO settings require the SLO "All" privilege in all spaces';
const INDEX_DELETION_MESSAGE =
  'Updating global SLO settings requires the "delete_index" privilege on .slo-observability.sli-* indices';

describe('assertSloGlobalAdmin', () => {
  const request = httpServerMock.createKibanaRequest();

  const setup = ({
    useRbac,
    kibanaAuthorized,
    indexAuthorized = true,
  }: {
    useRbac: boolean;
    kibanaAuthorized: boolean;
    indexAuthorized?: boolean;
  }) => {
    const { authz } = securityMock.createSetup();
    authz.mode.useRbacForRequest.mockReturnValue(useRbac);
    jest.mocked(authz.actions.api.get).mockImplementation((operation) => `api:${operation}`);
    const globally = jest.fn().mockImplementation(async ({ elasticsearch }) => {
      const checksIndex = elasticsearch !== undefined;
      return {
        hasAllRequested: kibanaAuthorized && (!checksIndex || indexAuthorized),
        username: 'user',
        privileges: {
          kibana: [{ privilege: 'api:slo_write', authorized: kibanaAuthorized }],
          elasticsearch: {
            cluster: [],
            index: checksIndex
              ? {
                  [SLI_INDEX_PATTERN]: [{ privilege: 'delete_index', authorized: indexAuthorized }],
                }
              : {},
          },
        },
      };
    });
    authz.checkPrivilegesWithRequest.mockReturnValue({ globally });
    return { authz, globally };
  };

  it('allows the request when RBAC does not apply to it', async () => {
    const { authz, globally } = setup({ useRbac: false, kibanaAuthorized: false });

    await expect(
      assertSloGlobalAdmin({ authz, request, requireSliIndexDeletion: true })
    ).resolves.toBeUndefined();
    expect(globally).not.toHaveBeenCalled();
  });

  it('allows a user with the SLO write privilege in all spaces', async () => {
    const { authz, globally } = setup({ useRbac: true, kibanaAuthorized: true });

    await expect(assertSloGlobalAdmin({ authz, request })).resolves.toBeUndefined();
    expect(authz.checkPrivilegesWithRequest).toHaveBeenCalledWith(request);
    expect(globally).toHaveBeenCalledWith({ kibana: ['api:slo_write'] });
  });

  it('rejects a user without the SLO write privilege in all spaces', async () => {
    const { authz } = setup({ useRbac: true, kibanaAuthorized: false });

    const assertion = assertSloGlobalAdmin({ authz, request });

    await expect(assertion).rejects.toBeInstanceOf(SecurityException);
    await expect(assertion).rejects.toThrow(ALL_SPACES_MESSAGE);
  });

  describe('when SLI index deletion is required', () => {
    it('checks the SLO write privilege and the SLI index deletion privilege in one request', async () => {
      const { authz, globally } = setup({ useRbac: true, kibanaAuthorized: true });

      await expect(
        assertSloGlobalAdmin({ authz, request, requireSliIndexDeletion: true })
      ).resolves.toBeUndefined();
      expect(globally).toHaveBeenCalledTimes(1);
      expect(globally).toHaveBeenCalledWith({
        kibana: ['api:slo_write'],
        elasticsearch: { cluster: [], index: { [SLI_INDEX_PATTERN]: ['delete_index'] } },
      });
    });

    it('rejects a user without the SLI index deletion privilege', async () => {
      const { authz } = setup({ useRbac: true, kibanaAuthorized: true, indexAuthorized: false });

      const assertion = assertSloGlobalAdmin({ authz, request, requireSliIndexDeletion: true });

      await expect(assertion).rejects.toBeInstanceOf(SecurityException);
      await expect(assertion).rejects.toThrow(INDEX_DELETION_MESSAGE);
    });

    it('rejects a user without the SLO write privilege in all spaces first', async () => {
      const { authz } = setup({ useRbac: true, kibanaAuthorized: false, indexAuthorized: false });

      await expect(
        assertSloGlobalAdmin({ authz, request, requireSliIndexDeletion: true })
      ).rejects.toThrow(ALL_SPACES_MESSAGE);
    });
  });
});
