/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { KibanaResponseFactory } from '@kbn/core/server';
import type { EntityStoreRequestHandlerContext } from '../../types';
import type { AssetManagerClient } from '../../domain/asset_manager/asset_manager_client';
import { handleUpdateApiKey } from './update_api_key';

const authorized = {
  hasAllRequested: true,
  username: 'elastic',
  privileges: { kibana: [], elasticsearch: { cluster: [], index: {} } },
};

const unauthorized = {
  hasAllRequested: false,
  username: 'reader',
  privileges: {
    kibana: [],
    elasticsearch: {
      cluster: [],
      index: { 'logs-*': [{ privilege: 'read', authorized: false }] },
    },
  },
};

const createCtx = ({
  getPrivileges = jest.fn().mockResolvedValue(authorized),
}: { getPrivileges?: jest.Mock } = {}) => {
  const regenerateTaskApiKeys = jest.fn().mockResolvedValue({ updated: ['task-1'], failed: [] });
  return {
    ctx: {
      entityStore: Promise.resolve({
        logger: loggerMock.create(),
        assetManagerClient: {
          getPrivileges,
          getStoredAdditionalIndexPatterns: jest.fn().mockResolvedValue(['custom-*']),
          regenerateTaskApiKeys,
        } as unknown as AssetManagerClient,
      }),
      core: Promise.resolve({ security: { audit: { logger: { log: jest.fn() } } } }),
    } as unknown as EntityStoreRequestHandlerContext,
    getPrivileges,
    regenerateTaskApiKeys,
  };
};

const createRes = () =>
  ({
    ok: jest.fn(({ body }) => ({ status: 200, payload: body })),
    forbidden: jest.fn(({ body }) => ({ status: 403, payload: body })),
  }) as unknown as KibanaResponseFactory;

const createReq = () => ({ body: {} }) as unknown as Parameters<typeof handleUpdateApiKey>[1];

describe('handleUpdateApiKey', () => {
  it('checks the caller against the list extraction reads, not a fresh read of the data view', async () => {
    const { ctx, getPrivileges } = createCtx();
    const req = createReq();

    await handleUpdateApiKey(ctx, req, createRes());

    // Third argument undefined: the check covers the saved Security data view list.
    expect(getPrivileges).toHaveBeenCalledWith(req, ['custom-*'], undefined);
  });

  it('returns 403 and keeps the tasks on the current key when the caller cannot read the list', async () => {
    const { ctx, regenerateTaskApiKeys } = createCtx({
      getPrivileges: jest.fn().mockResolvedValue(unauthorized),
    });

    const result = await handleUpdateApiKey(ctx, createReq(), createRes());

    expect(result).toMatchObject({ status: 403 });
    expect(regenerateTaskApiKeys).not.toHaveBeenCalled();
  });

  it('moves the tasks to the caller when they can read the list', async () => {
    const { ctx, regenerateTaskApiKeys } = createCtx();

    const result = await handleUpdateApiKey(ctx, createReq(), createRes());

    expect(result).toMatchObject({ status: 200 });
    expect(regenerateTaskApiKeys).toHaveBeenCalledTimes(1);
  });
});
