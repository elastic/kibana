/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { securityMock } from '@kbn/security-plugin/server/mocks';
import { getSLOGlobalSettingsRoute, updateSLOGlobalSettingsRoute } from './global_settings';

const GET_ENDPOINT = 'GET /api/observability/slo_settings/global 2023-10-31';
const PUT_ENDPOINT = 'PUT /api/observability/slo_settings/global 2023-10-31';
const SLI_RETENTION_OVERRIDE = { enabled: true, periodDays: 200 };

describe('global SLO settings routes', () => {
  const createResources = () => {
    const globalSettingsRepository = {
      get: jest.fn().mockResolvedValue({}),
      getInstalledRounding: jest
        .fn()
        .mockResolvedValue({ defaultRounding: 'w', schedule: [{ from: null, rounding: 'M' }] }),
      save: jest.fn(),
    };
    const taskManager = { runSoon: jest.fn().mockResolvedValue({ id: 'task' }) };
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
        taskManager: { start: jest.fn().mockResolvedValue(taskManager) },
      },
      getScopedClients: jest.fn().mockResolvedValue({ globalSettingsRepository }),
    };
    return { globalSettingsRepository, resources, taskManager };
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
    const { globalSettingsRepository, resources, taskManager } = createResources();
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
    return { globalSettingsRepository, rbacResources, taskManager };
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
    const { globalSettingsRepository, rbacResources, taskManager } = createRbacResources();
    const sliIndexRounding = { rounding: 'daily' };

    await expect(
      updateSLOGlobalSettingsRoute[PUT_ENDPOINT].handler({
        ...rbacResources,
        params: { body: { sliIndexRounding } },
      } as never)
    ).resolves.toBeDefined();
    expect(globalSettingsRepository.save).toHaveBeenCalledWith({ sliIndexRounding });
    expect(taskManager.runSoon).toHaveBeenCalledWith('slo:resources-reconcile-task:1.0.0');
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
});
