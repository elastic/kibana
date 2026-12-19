/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { KibanaResponseFactory } from '@kbn/core/server';
import type { EntityStoreRequestHandlerContext } from '../../../types';
import type { LogsExtractionClient } from '../../../domain/logs_extraction';
import type { AssetManagerClient } from '../../../domain/asset_manager/asset_manager_client';
import { handleInstall } from '.';

const authorized = {
  hasAllRequested: true,
  username: 'elastic',
  privileges: { kibana: [], elasticsearch: { cluster: [], index: {} } },
};

const unauthorized = {
  hasAllRequested: false,
  username: 'installer',
  privileges: {
    kibana: [],
    elasticsearch: {
      cluster: [],
      index: { 'restricted-*': [{ privilege: 'read', authorized: false }] },
    },
  },
};

const createCtx = ({
  getPrivileges = jest.fn().mockResolvedValue(authorized),
  readDataViewIndexPatterns = jest.fn().mockResolvedValue(['logs-*', 'filebeat-*']),
  engines = [] as Array<{ type: string }>,
}: {
  getPrivileges?: jest.Mock;
  readDataViewIndexPatterns?: jest.Mock;
  engines?: Array<{ type: string }>;
} = {}) => {
  const init = jest.fn().mockResolvedValue(undefined);
  const maintainersInit = jest.fn().mockResolvedValue(undefined);
  return {
    ctx: {
      entityStore: Promise.resolve({
        logger: loggerMock.create(),
        assetManagerClient: {
          getPrivileges,
          getStatus: jest.fn().mockResolvedValue({ engines }),
          init,
        } as unknown as AssetManagerClient,
        entityMaintainersClient: { init: maintainersInit },
        logsExtractionClient: { readDataViewIndexPatterns } as unknown as LogsExtractionClient,
      }),
    } as unknown as EntityStoreRequestHandlerContext,
    getPrivileges,
    readDataViewIndexPatterns,
    init,
  };
};

const createRes = () =>
  ({
    ok: jest.fn(({ body }) => ({ status: 200, payload: body })),
    created: jest.fn(({ body }) => ({ status: 201, payload: body })),
    forbidden: jest.fn(({ body }) => ({ status: 403, payload: body })),
  }) as unknown as KibanaResponseFactory;

const createReq = (body: object) => ({ body }) as unknown as Parameters<typeof handleInstall>[1];

describe('handleInstall', () => {
  it('saves the data view list the caller was checked against', async () => {
    const { ctx, init, getPrivileges } = createCtx();
    const req = createReq({ entityTypes: ['host', 'user'] });

    const result = await handleInstall(ctx, req, createRes());

    expect(result).toMatchObject({ status: 201 });
    expect(getPrivileges).toHaveBeenCalledWith(req, undefined, ['logs-*', 'filebeat-*']);
    expect(init).toHaveBeenCalledWith(req, ['host', 'user'], undefined, undefined, undefined, [
      'logs-*',
      'filebeat-*',
    ]);
  });

  it('reads the data view once, so the checked and the saved list cannot differ', async () => {
    const readDataViewIndexPatterns = jest
      .fn()
      .mockResolvedValueOnce(['logs-*'])
      .mockResolvedValue(['logs-*', 'restricted-*']);
    const { ctx, init } = createCtx({ readDataViewIndexPatterns });

    await handleInstall(ctx, createReq({ entityTypes: ['host'] }), createRes());

    expect(readDataViewIndexPatterns).toHaveBeenCalledTimes(1);
    expect(init).toHaveBeenCalledWith(
      expect.anything(),
      ['host'],
      undefined,
      undefined,
      undefined,
      ['logs-*']
    );
  });

  it('returns 403 and installs nothing when the caller cannot read an index on the list', async () => {
    const { ctx, init } = createCtx({
      readDataViewIndexPatterns: jest.fn().mockResolvedValue(['logs-*', 'restricted-*']),
      getPrivileges: jest.fn().mockResolvedValue(unauthorized),
    });

    const result = await handleInstall(ctx, createReq({ entityTypes: ['host'] }), createRes());

    expect(result).toMatchObject({ status: 403 });
    expect(init).not.toHaveBeenCalled();
  });

  it('checks and saves the fallback list when the data view cannot be read', async () => {
    const { ctx, init, getPrivileges } = createCtx({
      readDataViewIndexPatterns: jest.fn().mockResolvedValue(undefined),
    });
    const req = createReq({ entityTypes: ['host'] });

    const result = await handleInstall(ctx, req, createRes());

    expect(result).toMatchObject({ status: 201 });
    expect(getPrivileges).toHaveBeenCalledWith(req, undefined, ['logs-*']);
    expect(init).toHaveBeenCalledWith(req, ['host'], undefined, undefined, undefined, ['logs-*']);
  });

  it('does nothing when every requested type is already installed', async () => {
    const { ctx, init } = createCtx({ engines: [{ type: 'host' }] });

    const result = await handleInstall(ctx, createReq({ entityTypes: ['host'] }), createRes());

    expect(result).toMatchObject({ status: 200 });
    expect(init).not.toHaveBeenCalled();
  });
});
