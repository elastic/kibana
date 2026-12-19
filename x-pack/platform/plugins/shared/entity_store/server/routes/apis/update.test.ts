/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { KibanaResponseFactory } from '@kbn/core/server';
import type { EntityStoreRequestHandlerContext } from '../../types';
import type { LogsExtractionClient } from '../../domain/logs_extraction';
import type { AssetManagerClient } from '../../domain/asset_manager/asset_manager_client';
import { handleUpdate, UpdateBodySchema } from './update';

describe('UpdateBodySchema refreshDataViewSources', () => {
  it('accepts a refresh on its own', () => {
    expect(UpdateBodySchema.safeParse({ refreshDataViewSources: true }).success).toBe(true);
  });

  it('accepts a refresh together with other settings', () => {
    expect(
      UpdateBodySchema.safeParse({
        refreshDataViewSources: true,
        logExtraction: { delay: '5m' },
      }).success
    ).toBe(true);
  });

  it('rejects refreshDataViewSources: false on its own, since nothing is asked for', () => {
    expect(UpdateBodySchema.safeParse({ refreshDataViewSources: false }).success).toBe(false);
  });

  it('rejects a value that is not a boolean', () => {
    expect(
      UpdateBodySchema.safeParse({ refreshDataViewSources: 'yes', logExtraction: { delay: '5m' } })
        .success
    ).toBe(false);
  });
});

describe('handleUpdate', () => {
  const authorized = {
    hasAllRequested: true,
    username: 'elastic',
    privileges: { kibana: [], elasticsearch: { cluster: [], index: {} } },
  };
  const unauthorized = {
    hasAllRequested: false,
    username: 'dv-editor',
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
    readDataViewIndexPatterns = jest.fn().mockResolvedValue(['logs-*', 'restricted-*']),
    updateConfig = jest.fn().mockResolvedValue({}),
    historyUpdateConfig = jest.fn().mockResolvedValue({}),
  }: {
    getPrivileges?: jest.Mock;
    readDataViewIndexPatterns?: jest.Mock;
    updateConfig?: jest.Mock;
    historyUpdateConfig?: jest.Mock;
  } = {}) => ({
    ctx: {
      entityStore: Promise.resolve({
        logger: loggerMock.create(),
        assetManagerClient: { getPrivileges } as unknown as AssetManagerClient,
        logsExtractionClient: {
          readDataViewIndexPatterns,
          updateConfig,
        } as unknown as LogsExtractionClient,
        historySnapshotClient: { updateConfig: historyUpdateConfig },
      }),
    } as unknown as EntityStoreRequestHandlerContext,
    getPrivileges,
    readDataViewIndexPatterns,
    updateConfig,
  });

  const createRes = () =>
    ({
      ok: jest.fn(({ body }) => ({ status: 200, payload: body })),
      notFound: jest.fn(({ body }) => ({ status: 404, payload: body })),
      forbidden: jest.fn(({ body }) => ({ status: 403, payload: body })),
      badRequest: jest.fn(({ body }) => ({ status: 400, payload: body })),
    }) as unknown as KibanaResponseFactory;

  const createReq = (body: object) => ({ body }) as unknown as Parameters<typeof handleUpdate>[1];

  describe('with refreshDataViewSources', () => {
    it('saves the data view list when the caller can read every index on it', async () => {
      const { ctx, updateConfig, getPrivileges } = createCtx();
      const req = createReq({ refreshDataViewSources: true });

      const result = await handleUpdate(ctx, req, createRes());

      expect(result).toMatchObject({ status: 200 });
      expect(getPrivileges).toHaveBeenCalledWith(req, undefined, ['logs-*', 'restricted-*']);
      expect(updateConfig).toHaveBeenCalledWith(undefined, undefined, ['logs-*', 'restricted-*']);
    });

    it('answers with the list it saved, so the caller can review it', async () => {
      const { ctx } = createCtx();

      const result = await handleUpdate(
        ctx,
        createReq({ refreshDataViewSources: true }),
        createRes()
      );

      expect(result).toMatchObject({
        status: 200,
        payload: { ok: true, dataViewIndexPatterns: ['logs-*', 'restricted-*'] },
      });
    });

    it('returns 403 and saves nothing when the caller cannot read an index on the list', async () => {
      const { ctx, updateConfig } = createCtx({
        getPrivileges: jest.fn().mockResolvedValue(unauthorized),
      });

      const result = await handleUpdate(
        ctx,
        createReq({ refreshDataViewSources: true }),
        createRes()
      );

      expect(result).toMatchObject({ status: 403 });
      expect(updateConfig).not.toHaveBeenCalled();
    });

    it('checks and saves the same list, read once', async () => {
      const readDataViewIndexPatterns = jest
        .fn()
        .mockResolvedValueOnce(['logs-*'])
        .mockResolvedValue(['logs-*', 'restricted-*']);
      const { ctx, updateConfig, getPrivileges } = createCtx({ readDataViewIndexPatterns });

      await handleUpdate(ctx, createReq({ refreshDataViewSources: true }), createRes());

      expect(readDataViewIndexPatterns).toHaveBeenCalledTimes(1);
      expect(getPrivileges).toHaveBeenCalledWith(expect.anything(), undefined, ['logs-*']);
      expect(updateConfig).toHaveBeenCalledWith(undefined, undefined, ['logs-*']);
    });

    it('returns 400 and saves nothing when the data view cannot be read', async () => {
      const { ctx, updateConfig, getPrivileges } = createCtx({
        readDataViewIndexPatterns: jest.fn().mockResolvedValue(undefined),
      });

      const result = await handleUpdate(
        ctx,
        createReq({ refreshDataViewSources: true }),
        createRes()
      );

      expect(result).toMatchObject({ status: 400 });
      expect(getPrivileges).not.toHaveBeenCalled();
      expect(updateConfig).not.toHaveBeenCalled();
    });

    it('saves the list together with other settings in one update', async () => {
      const { ctx, updateConfig } = createCtx();

      await handleUpdate(
        ctx,
        createReq({
          refreshDataViewSources: true,
          logExtraction: { delay: '5m' },
          excludedUserNames: ['svc'],
        }),
        createRes()
      );

      expect(updateConfig).toHaveBeenCalledTimes(1);
      expect(updateConfig).toHaveBeenCalledWith(
        { delay: '5m' },
        ['svc'],
        ['logs-*', 'restricted-*']
      );
    });

    it('returns 404 when the Entity Store is not installed', async () => {
      const { ctx } = createCtx({
        updateConfig: jest
          .fn()
          .mockRejectedValue(
            SavedObjectsErrorHelpers.createGenericNotFoundError('entity-store-global-state', 'x')
          ),
      });

      const result = await handleUpdate(
        ctx,
        createReq({ refreshDataViewSources: true }),
        createRes()
      );

      expect(result).toMatchObject({ status: 404 });
    });
  });

  describe('without refreshDataViewSources', () => {
    it('leaves the saved list alone and does not read the data view', async () => {
      const { ctx, updateConfig, readDataViewIndexPatterns } = createCtx();

      const result = await handleUpdate(
        ctx,
        createReq({ logExtraction: { delay: '5m' } }),
        createRes()
      );

      expect(result).toEqual({ status: 200, payload: { ok: true } });
      expect(readDataViewIndexPatterns).not.toHaveBeenCalled();
      expect(updateConfig).toHaveBeenCalledWith({ delay: '5m' }, undefined, undefined);
    });

    it('checks the caller against the list extraction reads (the saved list)', async () => {
      const { ctx, getPrivileges } = createCtx();
      const req = createReq({
        logExtraction: { delay: '5m', additionalIndexPatterns: ['custom-*'] },
      });

      await handleUpdate(ctx, req, createRes());

      expect(getPrivileges).toHaveBeenCalledWith(req, ['custom-*'], undefined);
    });

    it('does not treat refreshDataViewSources: false as a refresh', async () => {
      const { ctx, updateConfig, readDataViewIndexPatterns } = createCtx();

      await handleUpdate(
        ctx,
        createReq({ refreshDataViewSources: false, logExtraction: { delay: '5m' } }),
        createRes()
      );

      expect(readDataViewIndexPatterns).not.toHaveBeenCalled();
      expect(updateConfig).toHaveBeenCalledWith({ delay: '5m' }, undefined, undefined);
    });
  });
});

describe('UpdateBodySchema', () => {
  it('accepts log extraction on its own', () => {
    expect(UpdateBodySchema.safeParse({ logExtraction: { delay: '5m' } }).success).toBe(true);
  });

  it('accepts history snapshot interval and retention on their own', () => {
    expect(
      UpdateBodySchema.safeParse({ historySnapshot: { frequency: '12h', retentionDays: 90 } })
        .success
    ).toBe(true);
    expect(UpdateBodySchema.safeParse({ historySnapshot: { frequency: '1h' } }).success).toBe(true);
    expect(UpdateBodySchema.safeParse({ historySnapshot: { retentionDays: 1 } }).success).toBe(
      true
    );
  });

  it('accepts both config sections together', () => {
    expect(
      UpdateBodySchema.safeParse({
        logExtraction: { frequency: '2m' },
        historySnapshot: { retentionDays: 60 },
      }).success
    ).toBe(true);
  });

  it('rejects an empty body', () => {
    const result = UpdateBodySchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.message.includes('required'))).toBe(true);
    }
  });

  it('rejects an empty history snapshot object', () => {
    expect(UpdateBodySchema.safeParse({ historySnapshot: {} }).success).toBe(false);
  });

  it('rejects a history snapshot interval shorter than 1 hour', () => {
    const result = UpdateBodySchema.safeParse({ historySnapshot: { frequency: '30m' } });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(
        result.error.issues.some(
          (issue) => typeof issue.message === 'string' && issue.message.includes('1 hour')
        )
      ).toBe(true);
    }
  });

  it('rejects retentionDays outside 1..3650', () => {
    expect(UpdateBodySchema.safeParse({ historySnapshot: { retentionDays: 0 } }).success).toBe(
      false
    );
    expect(UpdateBodySchema.safeParse({ historySnapshot: { retentionDays: 3651 } }).success).toBe(
      false
    );
    expect(UpdateBodySchema.safeParse({ historySnapshot: { retentionDays: 1.5 } }).success).toBe(
      false
    );
  });
});
