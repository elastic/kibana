/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { getConnectorType } from '../../fixtures';
import { createCatalogIconStore } from './catalog_icon_store';
import { CATALOG_START_LOAD_TIMEOUT_MS } from './constants';
import { startConnectorCatalog } from './start_connector_catalog';
import type { ConnectorCatalogStorage, StoredCatalogDefinition } from './types';

const definition: StoredCatalogDefinition = {
  connectorId: '.catalog-test',
  version: '1.0.0',
  yaml: 'id: .catalog-test',
  contentHash: 'sha256:abc',
  catalogVersion: '2026.11.1',
};

const manifest = {
  raw: JSON.stringify({ connectors: [{ id: '.catalog-test', version: '1.0.0' }] }),
  seqNo: 0,
  primaryTerm: 1,
};

describe('startConnectorCatalog', () => {
  const logger = loggingSystemMock.createLogger();
  const storage: jest.Mocked<
    Pick<ConnectorCatalogStorage, 'getManifest' | 'getDefinitions' | 'getAssets'>
  > = {
    getManifest: jest.fn(),
    getDefinitions: jest.fn(),
    getAssets: jest.fn(),
  };
  const actionTypeRegistry = {
    has: jest.fn(),
    isVersioned: jest.fn(),
    hasVersion: jest.fn(),
    registerNewVersion: jest.fn(),
    markUnbuildableVersion: jest.fn(),
  };
  const buildType = jest.fn();

  const startCatalog = (overrides: Partial<Parameters<typeof startConnectorCatalog>[0]> = {}) =>
    startConnectorCatalog({
      isEnabled: true,
      storage,
      actionTypeRegistry,
      iconStore: createCatalogIconStore(),
      buildType,
      logger,
      ...overrides,
    });

  beforeEach(() => {
    jest.resetAllMocks();
    storage.getManifest.mockResolvedValue(manifest);
    storage.getDefinitions.mockResolvedValue([definition]);
    actionTypeRegistry.has.mockReturnValue(false);
    actionTypeRegistry.isVersioned.mockReturnValue(false);
    actionTypeRegistry.hasVersion.mockReturnValue(false);
    buildType.mockReturnValue(
      getConnectorType({
        id: '.catalog-test',
        name: 'Catalog test',
        minimumLicenseRequired: 'enterprise',
      })
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('calls no storage method and registers nothing when the config is off', async () => {
    const { ready } = startCatalog({ isEnabled: false });

    await expect(ready).resolves.toBeUndefined();

    expect(storage.getManifest).not.toHaveBeenCalled();
    expect(storage.getDefinitions).not.toHaveBeenCalled();
    expect(actionTypeRegistry.registerNewVersion).not.toHaveBeenCalled();
  });

  it('loads and logs the count at info', async () => {
    await startCatalog().ready;

    expect(storage.getManifest).toHaveBeenCalledTimes(1);
    expect(actionTypeRegistry.registerNewVersion).toHaveBeenCalledTimes(1);
    expect(actionTypeRegistry.registerNewVersion).toHaveBeenCalledWith(
      expect.objectContaining({ id: '.catalog-test' }),
      definition.version
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringMatching(/^Registered 1 connector type\(s\) from the connector catalog\.$/)
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('never calls a write method of the storage', async () => {
    const writableStorage = {
      ...storage,
      createDefinition: jest.fn(),
      createAsset: jest.fn(),
      replaceManifest: jest.fn(),
    };
    storage.getManifest.mockResolvedValue(undefined);
    const handle = startConnectorCatalog({
      isEnabled: true,
      storage: writableStorage,
      actionTypeRegistry,
      iconStore: createCatalogIconStore(),
      buildType,
      logger,
    });
    await handle.ready;

    expect(writableStorage.createDefinition).not.toHaveBeenCalled();
    expect(writableStorage.createAsset).not.toHaveBeenCalled();
    expect(writableStorage.replaceManifest).not.toHaveBeenCalled();
    expect(actionTypeRegistry.registerNewVersion).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('logs at warn and resolves when a read is rejected', async () => {
    storage.getManifest.mockRejectedValue(new Error('read failed'));

    await expect(startCatalog().ready).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('read failed'));
    expect(logger.info).not.toHaveBeenCalled();
  });

  describe('sync', () => {
    it('finishes the sync before reading from storage', async () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      const sync = jest.fn(() => promise);
      const { ready } = startCatalog({ sync });

      expect(sync).toHaveBeenCalledTimes(1);
      expect(storage.getManifest).not.toHaveBeenCalled();
      resolve();
      await ready;

      const [options] = storage.getManifest.mock.calls[0];
      expect(sync).toHaveBeenCalledWith(options?.signal);
      expect(actionTypeRegistry.registerNewVersion).toHaveBeenCalledTimes(1);
    });

    it('warns once and registers the stored type when sync fails', async () => {
      const sync = jest.fn().mockRejectedValue(new Error('source unavailable'));

      await expect(startCatalog({ sync }).ready).resolves.toBeUndefined();

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        'The connector catalog sync failed: source unavailable'
      );
      expect(actionTypeRegistry.registerNewVersion).toHaveBeenCalledTimes(1);
    });

    it('stops during a hung sync without reading storage or logging', async () => {
      const sync = jest.fn((_signal: AbortSignal) => new Promise<void>(() => {}));
      const { ready, stop } = startCatalog({ sync });

      stop();
      await expect(ready).resolves.toBeUndefined();

      const [[signal]] = sync.mock.calls;
      expect(signal.aborted).toBe(true);
      expect(storage.getManifest).not.toHaveBeenCalled();
      expect(actionTypeRegistry.registerNewVersion).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('gives the load its own timeout after a slow sync', async () => {
      jest.useFakeTimers();
      const { promise, resolve } = Promise.withResolvers<void>();
      const { ready } = startCatalog({ sync: () => promise, timeoutMs: 100 });

      await jest.advanceTimersByTimeAsync(200);
      expect(storage.getManifest).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();

      resolve();
      await ready;

      expect(actionTypeRegistry.registerNewVersion).toHaveBeenCalledTimes(1);
      expect(logger.warn).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
    });

    it('still times out a hung load after a successful sync', async () => {
      jest.useFakeTimers();
      const { promise, resolve } = Promise.withResolvers<void>();
      storage.getManifest.mockReturnValue(new Promise(() => {}));
      const { ready } = startCatalog({ sync: () => promise, timeoutMs: 100 });

      await jest.advanceTimersByTimeAsync(200);
      resolve();
      await jest.advanceTimersByTimeAsync(99);
      expect(storage.getManifest).toHaveBeenCalledTimes(1);
      expect(logger.warn).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(1);
      await ready;

      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('load timed out after 100 ms')
      );
      expect(actionTypeRegistry.registerNewVersion).not.toHaveBeenCalled();
    });

    it('times out a hung sync, warns, and still loads the stored catalog', async () => {
      jest.useFakeTimers();
      const sync = jest.fn((_signal: AbortSignal) => new Promise<void>(() => {}));
      const { ready } = startCatalog({ sync, syncTimeoutMs: 100, timeoutMs: 1000 });

      await jest.advanceTimersByTimeAsync(99);
      expect(storage.getManifest).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(1);
      await ready;

      const [[syncSignal]] = sync.mock.calls;
      expect(syncSignal.aborted).toBe(true);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        'The connector catalog sync timed out after 100 ms. Loading the stored catalog.'
      );
      const [{ signal: loadSignal }] = storage.getManifest.mock.calls[0] as [
        { signal: AbortSignal },
      ];
      expect(loadSignal.aborted).toBe(false);
      expect(actionTypeRegistry.registerNewVersion).toHaveBeenCalledTimes(1);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('does not warn about a timeout when the sync rejects on abort at the deadline', async () => {
      jest.useFakeTimers();
      const sync = jest.fn(
        (signal: AbortSignal) =>
          new Promise<void>((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          })
      );
      const { ready } = startCatalog({ sync, syncTimeoutMs: 100 });

      await jest.advanceTimersByTimeAsync(100);
      await ready;

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('sync timed out'));
      expect(actionTypeRegistry.registerNewVersion).toHaveBeenCalledTimes(1);
    });

    it('does not run sync when the catalog is disabled', async () => {
      const sync = jest.fn();

      await startCatalog({ isEnabled: false, sync }).ready;

      expect(sync).not.toHaveBeenCalled();
      expect(storage.getManifest).not.toHaveBeenCalled();
    });
  });

  describe('timeout', () => {
    it('resolves at the timeout with a warn log when a read never ends', async () => {
      jest.useFakeTimers();
      storage.getManifest.mockReturnValue(new Promise(() => {}));
      const onResolved = jest.fn();

      const promise = startCatalog().ready.then(onResolved);
      await jest.advanceTimersByTimeAsync(CATALOG_START_LOAD_TIMEOUT_MS - 1);
      expect(onResolved).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(1);
      await promise;

      expect(onResolved).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('timed out'));
    });

    it('passes an abort signal that aborts at the timeout', async () => {
      jest.useFakeTimers();
      storage.getManifest.mockReturnValue(new Promise(() => {}));

      const promise = startCatalog({ timeoutMs: 1000 }).ready;
      await jest.advanceTimersByTimeAsync(1000);
      await promise;

      const [{ signal }] = storage.getManifest.mock.calls[0] as [{ signal: AbortSignal }];
      expect(signal.aborted).toBe(true);
    });

    it('registers nothing when the ES read ends after the timeout', async () => {
      jest.useFakeTimers();
      let resolveManifest: (value: typeof manifest) => void = () => {};
      storage.getManifest.mockReturnValue(
        new Promise<typeof manifest>((resolve) => {
          resolveManifest = resolve;
        })
      );

      const promise = startCatalog({ timeoutMs: 1000 }).ready;
      await jest.advanceTimersByTimeAsync(1000);
      await promise;
      resolveManifest(manifest);
      await jest.advanceTimersByTimeAsync(0);

      expect(storage.getDefinitions).not.toHaveBeenCalled();
      expect(actionTypeRegistry.registerNewVersion).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
    });

    it('clears the timer when the load ends before the timeout', async () => {
      jest.useFakeTimers();

      await startCatalog().ready;

      expect(jest.getTimerCount()).toBe(0);
    });
  });

  describe('stop()', () => {
    it('aborts a running load without warn or info logs', async () => {
      jest.useFakeTimers();
      storage.getManifest.mockReturnValue(new Promise(() => {}));
      const { ready, stop } = startCatalog();

      await jest.advanceTimersByTimeAsync(0);
      expect(storage.getManifest).toHaveBeenCalledTimes(1);

      stop();
      await ready;

      const [{ signal }] = storage.getManifest.mock.calls[0] as [{ signal: AbortSignal }];
      expect(signal.aborted).toBe(true);
      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
      expect(actionTypeRegistry.registerNewVersion).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
    });
  });
});
