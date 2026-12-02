/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, KibanaResponseFactory } from '@kbn/core/server';
import type { EntityStoreRequestHandlerContext } from '../../types';
import type { AssetManagerClient } from '../../domain/asset_manager/asset_manager_client';
import { ENTITY_STORE_STATUS } from '../../domain/constants';
import { handleSystemEventsSetup } from './system_events_setup';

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
      cluster: [{ privilege: 'manage_index_templates', authorized: false }],
      index: {},
    },
  },
};

const createCtx = ({
  privileges = authorized,
  installed = true,
}: { privileges?: typeof authorized | typeof unauthorized; installed?: boolean } = {}) => {
  const installSystemEvents = jest.fn().mockResolvedValue(installed);
  const ctx = {
    entityStore: Promise.resolve({
      namespace: 'default',
      assetManagerClient: {
        getPrivileges: jest.fn().mockResolvedValue(privileges),
        getStatus: jest.fn().mockResolvedValue({ status: ENTITY_STORE_STATUS.RUNNING }),
        installSystemEvents,
      } as unknown as AssetManagerClient,
    }),
  } as unknown as EntityStoreRequestHandlerContext;
  return { ctx, installSystemEvents };
};

const createRes = () =>
  ({
    ok: jest.fn(({ body }) => ({ status: 200, payload: body })),
    forbidden: jest.fn(({ body }) => ({ status: 403, payload: body })),
  }) as unknown as KibanaResponseFactory;

const req = {} as KibanaRequest;

describe('handleSystemEventsSetup', () => {
  it('rejects a caller without Entity Store privileges and installs nothing', async () => {
    const { ctx, installSystemEvents } = createCtx({ privileges: unauthorized });

    const result = await handleSystemEventsSetup(ctx, req, createRes());

    expect(result).toMatchObject({ status: 403 });
    expect(installSystemEvents).not.toHaveBeenCalled();
  });

  it('returns the dashboard id when the install succeeds', async () => {
    const { ctx } = createCtx();

    const result = await handleSystemEventsSetup(ctx, req, createRes());

    expect(result).toEqual({
      status: 200,
      payload: { installed: true, dashboardId: expect.any(String) },
    });
  });

  it('reports installed: false without a dashboard id when the install fails', async () => {
    const { ctx } = createCtx({ installed: false });

    const result = await handleSystemEventsSetup(ctx, req, createRes());

    expect(result).toEqual({ status: 200, payload: { installed: false } });
  });
});
