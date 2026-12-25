/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { KibanaRequest, KibanaResponseFactory } from '@kbn/core/server';
import type { EntityStoreRequestHandlerContext } from '../../types';
import {
  handleInstallFeatureFlaggedType,
  handleUninstallFeatureFlaggedType,
} from './feature_flagged_type_lifecycle';
import { EntityTypeNotEnabledError } from '../../domain/errors';

describe('feature-flagged type lifecycle routes', () => {
  const req = { params: { entityType: 'ai_agent' } } as unknown as KibanaRequest<{
    entityType: 'ai_agent';
  }>;

  let assetManagerClient: {
    getPrivileges: jest.Mock;
    getStatus: jest.Mock;
    init: jest.Mock;
    uninstall: jest.Mock;
  };
  let entityMaintainersClient: { init: jest.Mock };
  let res: KibanaResponseFactory;

  const ctx = () =>
    ({
      entityStore: Promise.resolve({
        logger: loggerMock.create(),
        assetManagerClient,
        entityMaintainersClient,
      }),
    }) as unknown as EntityStoreRequestHandlerContext;

  beforeEach(() => {
    assetManagerClient = {
      getPrivileges: jest.fn().mockResolvedValue({ hasAllRequested: true }),
      getStatus: jest.fn().mockResolvedValue({ engines: [{ type: 'host' }] }),
      init: jest.fn().mockResolvedValue(undefined),
      uninstall: jest.fn().mockResolvedValue(true),
    };
    entityMaintainersClient = { init: jest.fn().mockResolvedValue(undefined) };
    res = {
      ok: jest.fn((args) => ({ status: 200, ...args })),
      created: jest.fn((args) => ({ status: 201, ...args })),
      notFound: jest.fn((args) => ({ status: 404, ...args })),
      forbidden: jest.fn((args) => ({ status: 403, ...args })),
    } as unknown as KibanaResponseFactory;
  });

  describe('install', () => {
    it('installs only the requested type, with default settings', async () => {
      const result = await handleInstallFeatureFlaggedType(ctx(), req, res);

      expect(assetManagerClient.init).toHaveBeenCalledWith(req, ['ai_agent']);
      expect(entityMaintainersClient.init).toHaveBeenCalledWith(req);
      expect(result).toMatchObject({ status: 201 });
    });

    it('is a no-op when the type is already installed', async () => {
      assetManagerClient.getStatus.mockResolvedValue({ engines: [{ type: 'ai_agent' }] });

      const result = await handleInstallFeatureFlaggedType(ctx(), req, res);

      expect(assetManagerClient.init).not.toHaveBeenCalled();
      expect(result).toMatchObject({ status: 200 });
    });

    it('returns 404 when the flag turns off between the middleware and the install', async () => {
      assetManagerClient.init.mockRejectedValue(new EntityTypeNotEnabledError(['ai_agent']));

      const result = await handleInstallFeatureFlaggedType(ctx(), req, res);

      expect(result).toMatchObject({ status: 404 });
      expect(entityMaintainersClient.init).not.toHaveBeenCalled();
    });

    it('requires the Entity Store privileges', async () => {
      assetManagerClient.getPrivileges.mockResolvedValue({
        hasAllRequested: false,
        username: 'viewer',
        privileges: { kibana: [], elasticsearch: { cluster: [], index: {} } },
      });

      const result = await handleInstallFeatureFlaggedType(ctx(), req, res);

      expect(result).toMatchObject({ status: 403 });
      expect(assetManagerClient.init).not.toHaveBeenCalled();
    });
  });

  describe('uninstall', () => {
    it('uninstalls only the requested type', async () => {
      const result = await handleUninstallFeatureFlaggedType(ctx(), req, res);

      expect(assetManagerClient.uninstall).toHaveBeenCalledWith('ai_agent');
      expect(result).toMatchObject({ status: 200 });
    });
  });
});
