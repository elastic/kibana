/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  elasticsearchServiceMock,
  httpServerMock,
  httpServiceMock,
  loggingSystemMock,
  savedObjectsClientMock,
} from '@kbn/core/server/mocks';
import { licenseMock } from '@kbn/licensing-plugin/common/licensing.mock';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { createSloClient } from '../client';
import { SLOResourcesNotInstalled } from '../errors';
import { createSLORepositoryMock, createTransformManagerMock } from '../services/mocks';
import { createSLORoute } from './create_slo';
import { resetSLORoute } from './reset_slo';
import { updateSLORoute } from './update_slo';

const WRITE_ROUTES = [
  ['create', createSLORoute],
  ['update', updateSLORoute],
  ['reset', resetSLORoute],
] as const;

describe.each(WRITE_ROUTES)('%s SLO route install gate', (_name, routes) => {
  it('responds 503 before any SLO mutation when the resources are not installed', async () => {
    const [route] = Object.values(routes);
    const repository = createSLORepositoryMock();
    const transformManager = createTransformManagerMock();
    const getScopedClients = jest.fn();
    const ensureInstalled = jest.fn().mockRejectedValue(new SLOResourcesNotInstalled('not ready'));
    const request = httpServerMock.createKibanaRequest();
    const licensing = licensingMock.createStart();
    licensing.getLicense.mockResolvedValue(
      licenseMock.createLicense({ license: { type: 'platinum' } })
    );
    const getSloClient = async () =>
      createSloClient({
        request,
        logger: loggingSystemMock.createLogger(),
        scopedClients: {
          scopedClusterClient: elasticsearchServiceMock.createScopedClusterClient(),
          internalSoClient: savedObjectsClientMock.create(),
          spaceId: 'default',
          repository,
          settingsRepository: { get: jest.fn(), save: jest.fn() },
          transformManager,
          summaryTransformManager: createTransformManagerMock(),
          telemetry: { report: jest.fn() },
          username: 'elastic',
          basePath: httpServiceMock.createBasePath(),
          getRulesClient: jest.fn(),
        },
        resourceInstallState: { ensureInstalled },
        licensing,
      });
    const resources = {
      request,
      params: { path: { id: 'my-slo-id' }, body: {} },
      logger: { debug: jest.fn() },
      plugins: {
        licensing: {
          start: async () => ({ getLicense: async () => ({ hasAtLeast: () => true }) }),
        },
      },
      resourceInstallState: { ensureInstalled },
      getScopedClients,
      getSloClient,
    };

    await expect(
      route.handler(resources as unknown as Parameters<typeof route.handler>[0])
    ).rejects.toMatchObject({ output: { statusCode: 503 }, message: 'not ready' });

    expect(ensureInstalled).toHaveBeenCalledTimes(1);
    expect(getScopedClients).not.toHaveBeenCalled();
    expect(repository.create).not.toHaveBeenCalled();
    expect(repository.update).not.toHaveBeenCalled();
    expect(transformManager.install).not.toHaveBeenCalled();
  });
});
