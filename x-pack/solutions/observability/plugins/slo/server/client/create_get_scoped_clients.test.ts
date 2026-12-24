/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { SloTelemetryService } from '../lib/telemetry';
import { createSLO } from '../services/fixtures/slo';
import { createGetScopedClients } from './create_get_scoped_clients';

const mockGenerateRollupTransform = jest.fn().mockResolvedValue({});

jest.mock('../services/transform_generators', () => ({
  ...jest.requireActual('../services/transform_generators'),
  generateRollupTransform: (...args: Parameters<typeof mockGenerateRollupTransform>) =>
    mockGenerateRollupTransform(...args),
}));

describe('createGetScopedClients', () => {
  const setup = () => {
    const dataViewsService = { get: jest.fn() };
    const rulesClient = { find: jest.fn() };
    const racClient = { getAlertSummary: jest.fn() };
    const pluginsStart = {
      dataViews: { dataViewsServiceFactory: jest.fn().mockResolvedValue(dataViewsService) },
      alerting: { getRulesClientWithRequest: jest.fn().mockResolvedValue(rulesClient) },
      ruleRegistry: { getRacClientWithRequest: jest.fn().mockResolvedValue(racClient) },
      spaces: {
        spacesService: {
          getActiveSpace: jest.fn().mockResolvedValue({ id: 'my-space' }),
        },
      },
    };
    const coreStart = coreMock.createStart();
    const core = coreMock.createSetup();
    core.getStartServices.mockResolvedValue([coreStart, pluginsStart, {}]);

    const getScopedClients = createGetScopedClients({
      core,
      isServerless: false,
      isCpsEnabled: false,
      isDev: false,
      telemetryService: new SloTelemetryService(
        { reportEvent: jest.fn() },
        loggingSystemMock.createLogger()
      ),
    });

    return { getScopedClients, coreStart, pluginsStart, dataViewsService, rulesClient, racClient };
  };

  const scopedClientsFor = (getScopedClients: ReturnType<typeof setup>['getScopedClients']) =>
    getScopedClients({
      request: httpServerMock.createKibanaRequest(),
      logger: loggingSystemMock.createLogger(),
    });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('does not build the rules, rac and data views clients until they are requested', async () => {
    const { getScopedClients, pluginsStart } = setup();

    await scopedClientsFor(getScopedClients);

    expect(pluginsStart.alerting.getRulesClientWithRequest).not.toHaveBeenCalled();
    expect(pluginsStart.ruleRegistry.getRacClientWithRequest).not.toHaveBeenCalled();
    expect(pluginsStart.dataViews.dataViewsServiceFactory).not.toHaveBeenCalled();
  });

  it('builds each lazy client once per request', async () => {
    const { getScopedClients, pluginsStart, dataViewsService, rulesClient, racClient } = setup();

    const { getRulesClient, getRacClient, getDataViewsService } =
      await scopedClientsFor(getScopedClients);

    await expect(getRulesClient()).resolves.toBe(rulesClient);
    await expect(getRulesClient()).resolves.toBe(rulesClient);
    await expect(getRacClient()).resolves.toBe(racClient);
    await expect(getRacClient()).resolves.toBe(racClient);
    await expect(getDataViewsService()).resolves.toBe(dataViewsService);
    await expect(getDataViewsService()).resolves.toBe(dataViewsService);

    expect(pluginsStart.alerting.getRulesClientWithRequest).toHaveBeenCalledTimes(1);
    expect(pluginsStart.ruleRegistry.getRacClientWithRequest).toHaveBeenCalledTimes(1);
    expect(pluginsStart.dataViews.dataViewsServiceFactory).toHaveBeenCalledTimes(1);
  });

  it('resolves the data views service when generating a rollup transform', async () => {
    const { getScopedClients, pluginsStart, dataViewsService } = setup();
    const { transformManager } = await scopedClientsFor(getScopedClients);

    await transformManager.inspect(createSLO());

    expect(pluginsStart.dataViews.dataViewsServiceFactory).toHaveBeenCalledTimes(1);
    expect(mockGenerateRollupTransform).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ spaceId: 'my-space', dataViewsService })
    );
  });

  it('shares one internal saved objects client across requests', async () => {
    const { getScopedClients, coreStart } = setup();

    const first = await scopedClientsFor(getScopedClients);
    const second = await scopedClientsFor(getScopedClients);

    expect(second.internalSoClient).toBe(first.internalSoClient);
    expect(coreStart.savedObjects.createInternalRepository).toHaveBeenCalledTimes(1);
  });

  it('resolves the space id from the active space', async () => {
    const { getScopedClients, pluginsStart } = setup();
    pluginsStart.spaces.spacesService.getActiveSpace.mockResolvedValue({ id: 'active-space' });

    const { spaceId } = await scopedClientsFor(getScopedClients);

    expect(spaceId).toBe('active-space');
  });

  it('rejects when the active space cannot be read', async () => {
    const { getScopedClients, pluginsStart } = setup();
    pluginsStart.spaces.spacesService.getActiveSpace.mockRejectedValue(new Error('not found'));

    await expect(scopedClientsFor(getScopedClients)).rejects.toThrow('not found');
  });
});
