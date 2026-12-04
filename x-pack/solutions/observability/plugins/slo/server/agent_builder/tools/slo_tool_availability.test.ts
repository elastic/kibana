/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, loggingSystemMock, uiSettingsServiceMock } from '@kbn/core/server/mocks';
import { licenseMock } from '@kbn/licensing-plugin/common/licensing.mock';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import { createSloToolAvailability } from './slo_tool_availability';

describe('createSloToolAvailability', () => {
  const setup = ({
    licenseType = 'platinum',
    authorized = true,
  }: {
    licenseType?: 'basic' | 'platinum';
    authorized?: boolean;
  }) => {
    const licensing = licensingMock.createStart();
    licensing.getLicense.mockResolvedValue(
      licenseMock.createLicense({ license: { type: licenseType } })
    );
    const { authz } = securityMock.createSetup();
    authz.mode.useRbacForRequest.mockReturnValue(true);
    jest.mocked(authz.actions.api.get).mockImplementation((operation) => `api:${operation}`);
    const atSpace = jest.fn().mockResolvedValue({
      hasAllRequested: authorized,
      username: 'user',
      privileges: { kibana: [], elasticsearch: { cluster: [], index: {} } },
    });
    authz.checkPrivilegesWithRequest.mockReturnValue({ atSpace });

    const availability = createSloToolAvailability(
      {
        getSloClient: jest.fn(),
        getLicensing: async () => licensing,
        authz,
        logger: loggingSystemMock.createLogger(),
      },
      'slo_write'
    );
    const context = {
      request: httpServerMock.createKibanaRequest(),
      uiSettings: uiSettingsServiceMock.createClient(),
      spaceId: 'my-space',
    };

    return { availability, atSpace, context };
  };

  it('is cached per space and user', () => {
    const { availability } = setup({});

    expect(availability.cacheMode).toBe('space-user');
  });

  it('is available with a platinum license and the privilege', async () => {
    const { availability, atSpace, context } = setup({});

    await expect(availability.handler(context)).resolves.toEqual({ status: 'available' });
    expect(atSpace).toHaveBeenCalledWith('my-space', { kibana: ['api:slo_write'] });
  });

  it('is unavailable without a platinum license', async () => {
    const { availability, context } = setup({ licenseType: 'basic' });

    await expect(availability.handler(context)).resolves.toEqual({
      status: 'unavailable',
      reason: 'Platinum license or higher is needed to make use of this feature.',
    });
  });

  it('is unavailable without the privilege', async () => {
    const { availability, context } = setup({ authorized: false });

    await expect(availability.handler(context)).resolves.toEqual({
      status: 'unavailable',
      reason: 'Missing the [slo_write] privilege for SLOs in space [my-space]',
    });
  });
});
