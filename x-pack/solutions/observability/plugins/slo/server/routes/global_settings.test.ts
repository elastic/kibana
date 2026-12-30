/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { securityMock } from '@kbn/security-plugin/server/mocks';
import { SLOResourcesNotInstalled } from '../errors';
import { getSLOGlobalSettingsRoute, updateSLOGlobalSettingsRoute } from './global_settings';

const GET_ENDPOINT = 'GET /api/observability/slo_settings/global 2023-10-31';
const PUT_ENDPOINT = 'PUT /api/observability/slo_settings/global 2023-10-31';
const SLI_RETENTION_OVERRIDE = { enabled: true, periodDays: 200 };

describe('global SLO settings routes', () => {
  const createResources = () => {
    const globalSettingsRepository = {
      getWithInternal: jest.fn().mockResolvedValue({
        settings: {},
        internal: { defaultRounding: 'w', roundingSchedule: [{ from: null, rounding: 'M' }] },
      }),
      getRoundingState: jest.fn().mockResolvedValue({
        requested: undefined,
        internal: { defaultRounding: 'w', roundingSchedule: [{ from: null, rounding: 'M' }] },
        version: 'v1',
      }),
      save: jest.fn(),
    };
    const applyRoundingSchedule = jest.fn().mockResolvedValue([{ from: null, rounding: 'M' }]);
    const resourceInstallState = {
      runWithInstallLock: jest.fn((callback) => callback(applyRoundingSchedule)),
    };
    const resources = {
      request: {},
      logger: {},
      config: { sliRetention: SLI_RETENTION_OVERRIDE },
      plugins: {
        licensing: {
          start: jest.fn().mockResolvedValue({
            getLicense: jest.fn().mockResolvedValue({ hasAtLeast: () => true }),
          }),
        },
        security: {
          setup: { authz: { mode: { useRbacForRequest: () => false } } },
        },
        taskManager: { start: jest.fn().mockResolvedValue({ runSoon: jest.fn() }) },
      },
      resourceInstallState,
      getScopedClients: jest.fn().mockResolvedValue({ globalSettingsRepository }),
    };
    return { globalSettingsRepository, resources, resourceInstallState, applyRoundingSchedule };
  };

  it('GET resolves the effective settings from the kibana.yml override', async () => {
    const { resources } = createResources();

    const response = await getSLOGlobalSettingsRoute[GET_ENDPOINT].handler(resources as never);

    expect(response).toEqual(
      expect.objectContaining({
        sliRetention: expect.objectContaining({
          effective: { ...SLI_RETENTION_OVERRIDE, source: 'config' },
        }),
        sliIndexRounding: {
          rounding: 'weekly',
          source: 'default',
          updatedAt: null,
          schedule: [{ from: null, rounding: 'monthly' }],
        },
      })
    );
  });

  const createRbacResources = () => {
    const { globalSettingsRepository, resources, applyRoundingSchedule } = createResources();
    const { authz } = securityMock.createSetup();
    authz.mode.useRbacForRequest.mockReturnValue(true);
    const globally = jest.fn().mockImplementation(async ({ elasticsearch }) => ({
      hasAllRequested: elasticsearch === undefined,
      username: 'user',
      privileges: {
        kibana: [{ privilege: 'api:slo_write', authorized: true }],
        elasticsearch: { cluster: [], index: {} },
      },
    }));
    authz.checkPrivilegesWithRequest.mockReturnValue({ globally });
    const rbacResources = {
      ...resources,
      plugins: { ...resources.plugins, security: { setup: { authz } } },
    };
    return { globalSettingsRepository, rbacResources, applyRoundingSchedule };
  };

  it('PUT of the SLI retention requires the SLI index deletion privilege, GET does not', async () => {
    const { globalSettingsRepository, rbacResources } = createRbacResources();

    await expect(
      getSLOGlobalSettingsRoute[GET_ENDPOINT].handler(rbacResources as never)
    ).resolves.toBeDefined();
    await expect(
      updateSLOGlobalSettingsRoute[PUT_ENDPOINT].handler({
        ...rbacResources,
        params: { body: { sliRetention: { enabled: true, periodDays: 180 } } },
      } as never)
    ).rejects.toMatchObject({ output: { statusCode: 403 } });
    expect(globalSettingsRepository.save).not.toHaveBeenCalled();
  });

  it('PUT of the SLI index rounding alone does not require the SLI index deletion privilege', async () => {
    const { globalSettingsRepository, rbacResources, applyRoundingSchedule } =
      createRbacResources();
    const sliIndexRounding = { rounding: 'daily' };

    await expect(
      updateSLOGlobalSettingsRoute[PUT_ENDPOINT].handler({
        ...rbacResources,
        params: { body: { sliIndexRounding } },
      } as never)
    ).resolves.toBeDefined();
    expect(globalSettingsRepository.save).toHaveBeenCalledWith({ sliIndexRounding });
    expect(applyRoundingSchedule).toHaveBeenCalledTimes(1);
  });

  it('PUT saves and resolves the effective settings from the kibana.yml override', async () => {
    const { globalSettingsRepository, resources } = createResources();
    const sliRetention = { enabled: false, periodDays: 400 };
    globalSettingsRepository.save.mockResolvedValue({
      sliRetention: { ...sliRetention, updatedAt: new Date() },
    });

    const response = await updateSLOGlobalSettingsRoute[PUT_ENDPOINT].handler({
      ...resources,
      params: { body: { sliRetention } },
    } as never);

    expect(globalSettingsRepository.save).toHaveBeenCalledWith({ sliRetention });
    expect(response).toEqual(
      expect.objectContaining({
        sliRetention: expect.objectContaining({
          ...sliRetention,
          effective: { ...SLI_RETENTION_OVERRIDE, source: 'config' },
        }),
      })
    );
  });

  it('PUT answers 503 and saves nothing when the SLO resource installer lock stays held', async () => {
    const { globalSettingsRepository, resources, resourceInstallState } = createResources();
    resourceInstallState.runWithInstallLock.mockRejectedValue(
      new SLOResourcesNotInstalled('SLO resources are being installed by another process')
    );

    await expect(
      updateSLOGlobalSettingsRoute[PUT_ENDPOINT].handler({
        ...resources,
        params: { body: { sliIndexRounding: { rounding: 'daily' } } },
      } as never)
    ).rejects.toMatchObject({
      output: { statusCode: 503 },
      message: 'SLO resources are being installed by another process',
    });
    expect(globalSettingsRepository.save).not.toHaveBeenCalled();
  });

  it('PUT answers 409 and saves nothing when the SLI index rounding schedule is full', async () => {
    const { globalSettingsRepository, resources, applyRoundingSchedule } = createResources();
    const roundingSchedule = Array.from({ length: 100 }, (_, index) => ({
      from: index === 0 ? null : new Date(Date.UTC(2000, 0, index)).toISOString(),
      rounding: index % 2 === 0 ? 'M' : 'w',
    }));
    globalSettingsRepository.getRoundingState.mockResolvedValue({
      requested: 'weekly',
      internal: { defaultRounding: 'M', roundingSchedule },
      version: 'v1',
    });

    await expect(
      updateSLOGlobalSettingsRoute[PUT_ENDPOINT].handler({
        ...resources,
        params: { body: { sliIndexRounding: { rounding: 'daily' } } },
      } as never)
    ).rejects.toMatchObject({
      output: { statusCode: 409 },
      message: 'The SLI index rounding schedule is full, the rounding cannot change',
    });
    expect(globalSettingsRepository.save).not.toHaveBeenCalled();
    expect(applyRoundingSchedule).not.toHaveBeenCalled();
  });
});
