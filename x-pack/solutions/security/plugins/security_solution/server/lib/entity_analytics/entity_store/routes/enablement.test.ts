/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { DataViewsService } from '@kbn/data-views-plugin/common';
import {
  requestContextMock,
  requestMock,
  serverMock,
} from '../../../detection_engine/routes/__mocks__';
import type { EntityAnalyticsRoutesDeps } from '../../types';
import { checkAndInitAssetCriticalityResources } from '../../asset_criticality/check_and_init_asset_criticality_resources';
import type { ITelemetryEventsSender } from '../../../telemetry/sender';
import { enableEntityStoreRoute } from './enablement';

jest.mock('../../asset_criticality/check_and_init_asset_criticality_resources');
jest.mock('../../privilege_monitoring/check_and_init_privmon_resources');
jest.mock('./validation', () => {
  const { buildRouteValidationWithZod } = jest.requireActual('@kbn/zod-helpers');
  return { buildInitRequestBodyValidation: buildRouteValidationWithZod };
});

const missingPrivileges = {
  has_all_required: false,
  has_read_permissions: false,
  has_write_permissions: false,
  privileges: {
    elasticsearch: {
      cluster: { manage_transform: false },
      index: { 'risk-score.risk-score-latest-*': { read: true, manage: false } },
    },
    kibana: {},
  },
};

const allPrivileges = {
  has_all_required: true,
  has_read_permissions: true,
  has_write_permissions: true,
  privileges: {
    elasticsearch: {
      cluster: { manage_transform: true },
      index: { 'risk-score.risk-score-latest-*': { read: true, manage: true } },
    },
    kibana: {},
  },
};

describe('enable entity store route', () => {
  let server: ReturnType<typeof serverMock.create>;
  let context: ReturnType<typeof requestContextMock.convertContext>;
  let entityStoreClient: ReturnType<
    typeof requestContextMock.createTools
  >['clients']['entityStoreDataClient'];

  const request = requestMock.create({
    method: 'post',
    path: '/internal/entity_store/enable',
    body: { indexPattern: 'attacker-chosen-*' },
  });

  beforeEach(() => {
    jest.clearAllMocks();
    server = serverMock.create();
    const { clients } = requestContextMock.createTools();
    entityStoreClient = clients.entityStoreDataClient;
    clients.appClient.getSourcererDataViewId.mockReturnValue('security-solution');
    clients.appClient.getAlertsIndex.mockReturnValue('.alerts-security.alerts-default');

    const mockContext = requestContextMock.create(clients);
    mockContext.securitySolution.getDataViewsService.mockReturnValue({
      get: jest.fn().mockResolvedValue({ getIndexPattern: () => 'logs-*' }),
    } as unknown as DataViewsService);
    context = requestContextMock.convertContext(mockContext);

    enableEntityStoreRoute(
      server.router,
      loggingSystemMock.createLogger(),
      { reportEBT: jest.fn() } as unknown as ITelemetryEventsSender,
      {
        entityAnalytics: { entityStore: { developer: { pipelineDebugMode: false } } },
      } as unknown as EntityAnalyticsRoutesDeps['config']
    );
  });

  describe('when the caller lacks the required Elasticsearch privileges', () => {
    beforeEach(() => {
      entityStoreClient.getEntityStoreInitPrivileges.mockResolvedValue(missingPrivileges);
    });

    it('responds with 403 and describes the missing privileges', async () => {
      const response = await server.inject(request, context);

      expect(response.status).toEqual(403);
      expect(response.body.message).toContain('manage_transform');
    });

    it('does not create any resources or enable the entity store', async () => {
      await server.inject(request, context);

      expect(checkAndInitAssetCriticalityResources).not.toHaveBeenCalled();
      expect(entityStoreClient.enable).not.toHaveBeenCalled();
    });
  });

  describe('when the caller has the required Elasticsearch privileges', () => {
    beforeEach(() => {
      entityStoreClient.getEntityStoreInitPrivileges.mockResolvedValue(allPrivileges);
    });

    it('enables the entity store', async () => {
      entityStoreClient.enable.mockResolvedValue({ engines: [], succeeded: true });

      const response = await server.inject(request, context);

      expect(response.status).toEqual(200);
      expect(checkAndInitAssetCriticalityResources).toHaveBeenCalled();
      expect(entityStoreClient.enable).toHaveBeenCalled();
    });

    it('checks privileges on the requested index pattern too', async () => {
      entityStoreClient.enable.mockResolvedValue({ engines: [], succeeded: true });

      await server.inject(request, context);

      expect(entityStoreClient.getEntityStoreInitPrivileges).toHaveBeenCalledWith(
        expect.arrayContaining(['logs-*', 'attacker-chosen-*'])
      );
    });

    it('responds with an error instead of hanging when enabling fails', async () => {
      entityStoreClient.enable.mockRejectedValue(new Error('something went wrong'));

      const response = await server.inject(request, context);

      expect(response.status).toEqual(500);
    });
  });
});
