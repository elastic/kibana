/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObject, SavedObjectsUpdateResponse } from '@kbn/core-saved-objects-api-server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { EntityStoreGlobalStateClient } from '.';
import { EntityStoreGlobalStateTypeName } from './types';
import {
  DEFAULT_HISTORY_SNAPSHOT_FREQUENCY,
  DEFAULT_HISTORY_SNAPSHOT_RETENTION_DAYS,
  LATEST_LOG_EXTRACTION_DEFAULTS,
  MAX_ERROR_MESSAGE_LENGTH,
  type EntityStoreGlobalStateOverrides,
} from './constants';
import { LEGACY_LOG_EXTRACTION_DEFAULTS } from './legacy_defaults';

describe('EntityStoreGlobalStateClient', () => {
  const namespace = 'default';
  const soId = `${EntityStoreGlobalStateTypeName}-${namespace}`;

  // a 9.5 doc after the upgrade: legacy-era logsExtraction and a lastError over the 9.6 limit
  const storedBy95: EntityStoreGlobalStateOverrides = {
    defaultsVersion: 'legacy',
    logsExtraction: { ...LEGACY_LOG_EXTRACTION_DEFAULTS },
    historySnapshot: {
      status: 'started',
      frequency: '24h',
      retentionDays: 60,
      lastError: { message: 'x'.repeat(3000), timestamp: '2026-12-01T00:00:00.000Z' },
    },
  };

  let soClient: ReturnType<typeof savedObjectsClientMock.create>;
  let client: EntityStoreGlobalStateClient;

  const mockStored = (attributes?: EntityStoreGlobalStateOverrides, version?: string) => {
    if (attributes === undefined) {
      soClient.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(EntityStoreGlobalStateTypeName, soId)
      );
      return;
    }
    soClient.get.mockResolvedValue({
      id: soId,
      type: EntityStoreGlobalStateTypeName,
      attributes,
      version,
      references: [],
    } as SavedObject<EntityStoreGlobalStateOverrides>);
  };

  beforeEach(() => {
    soClient = savedObjectsClientMock.create();
    client = new EntityStoreGlobalStateClient(soClient, namespace, loggerMock.create());

    // echo back the written attributes, like the real SO client does
    soClient.create.mockImplementation(async (type, attributes, options) => ({
      id: options?.id ?? soId,
      type,
      attributes,
      references: [],
    }));
    soClient.update.mockImplementation(
      async (type, id, attributes) =>
        ({ id, type, attributes, references: [] }) as SavedObjectsUpdateResponse<unknown>
    );
  });

  describe('find', () => {
    it('returns undefined when no global state exists', async () => {
      mockStored(undefined);

      await expect(client.find()).resolves.toBeUndefined();
      expect(soClient.get).toHaveBeenCalledWith(EntityStoreGlobalStateTypeName, soId);
    });

    it('strips legacy-era defaults and inflates with current defaults for legacy docs', async () => {
      mockStored({
        defaultsVersion: 'legacy',
        logsExtraction: { ...LEGACY_LOG_EXTRACTION_DEFAULTS, delay: '9m' },
      });

      const state = await client.find();

      expect(state?.logsExtraction).toEqual({ ...LATEST_LOG_EXTRACTION_DEFAULTS, delay: '9m' });
    });

    it('applies the latest defaults on top of stored overrides', async () => {
      mockStored({ logsExtraction: { frequency: '5m' } });

      const state = await client.find();

      expect(state?.logsExtraction).toEqual({
        ...LATEST_LOG_EXTRACTION_DEFAULTS,
        frequency: '5m',
      });
      expect(state?.historySnapshot).toEqual({
        status: 'started',
        frequency: DEFAULT_HISTORY_SNAPSHOT_FREQUENCY,
        retentionDays: DEFAULT_HISTORY_SNAPSHOT_RETENTION_DAYS,
      });
    });

    it('cuts a stored lastError message over the limit instead of failing', async () => {
      mockStored(storedBy95);

      const state = await client.find();

      expect(state?.historySnapshot.lastError?.message).toBe('x'.repeat(MAX_ERROR_MESSAGE_LENGTH));
    });
  });

  describe('init', () => {
    it('fresh install persists provided overrides including values equal to current defaults', async () => {
      mockStored(undefined);

      // frequency '1m' equals the default but is explicitly passed — it is preserved as an override
      // so that future default changes don't silently affect this store
      const state = await client.init({ logsExtraction: { delay: '2m', frequency: '1m' } });

      expect(soClient.create).toHaveBeenCalledWith(
        EntityStoreGlobalStateTypeName,
        {
          defaultsVersion: 'latest',
          logsExtraction: { delay: '2m', frequency: '1m' },
        },
        { id: soId }
      );
      expect(state.logsExtraction).toEqual({
        ...LATEST_LOG_EXTRACTION_DEFAULTS,
        delay: '2m',
        frequency: '1m',
      });
    });

    it('fresh install with no args always persists logsExtraction:{} so the SO schema is satisfied', async () => {
      mockStored(undefined);

      const state = await client.init();

      expect(soClient.create).toHaveBeenCalledWith(
        EntityStoreGlobalStateTypeName,
        expect.objectContaining({ defaultsVersion: 'latest', logsExtraction: {} }),
        { id: soId }
      );
      expect(state.logsExtraction).toEqual(LATEST_LOG_EXTRACTION_DEFAULTS);
    });

    it('re-init without params keeps the existing overrides', async () => {
      mockStored({ logsExtraction: { delay: '9m' } });

      const state = await client.init();

      expect(soClient.update).toHaveBeenCalledWith(
        EntityStoreGlobalStateTypeName,
        soId,
        expect.objectContaining({ logsExtraction: { delay: '9m' } }),
        expect.objectContaining({ mergeAttributes: false })
      );
      expect(state.logsExtraction.delay).toBe('9m');
    });

    it('re-init merges the given state over the existing overrides', async () => {
      mockStored({ logsExtraction: { delay: '9m' } });

      const state = await client.init({ logsExtraction: { lookbackPeriod: '6h' } });

      expect(soClient.update).toHaveBeenCalledWith(
        EntityStoreGlobalStateTypeName,
        soId,
        expect.objectContaining({ logsExtraction: { delay: '9m', lookbackPeriod: '6h' } }),
        expect.objectContaining({ mergeAttributes: false })
      );
      expect(state.logsExtraction.lookbackPeriod).toBe('6h');
      expect(state.logsExtraction.delay).toBe('9m');
    });

    it('re-init preserves execution timestamps when resetting historySnapshot status', async () => {
      mockStored({
        historySnapshot: {
          status: 'stopped',
          frequency: '12h',
          lastExecutionTimestamp: '2026-01-01T00:00:00.000Z',
        },
      } as EntityStoreGlobalStateOverrides);

      const state = await client.init({
        historySnapshot: {
          status: 'started',
          frequency: DEFAULT_HISTORY_SNAPSHOT_FREQUENCY,
          retentionDays: DEFAULT_HISTORY_SNAPSHOT_RETENTION_DAYS,
        },
      });

      expect(state.historySnapshot).toEqual({
        status: 'started',
        frequency: DEFAULT_HISTORY_SNAPSHOT_FREQUENCY,
        retentionDays: DEFAULT_HISTORY_SNAPSHOT_RETENTION_DAYS,
        lastExecutionTimestamp: '2026-01-01T00:00:00.000Z',
      });
    });

    it('strips legacy-era defaults from the doc and preserves actual overrides on next write', async () => {
      // a doc written before the overrides format has every default of that era baked in
      mockStored({
        defaultsVersion: 'legacy',
        logsExtraction: { ...LEGACY_LOG_EXTRACTION_DEFAULTS, delay: '9m' },
      });

      await client.init();

      expect(soClient.update).toHaveBeenCalledWith(
        EntityStoreGlobalStateTypeName,
        soId,
        expect.objectContaining({
          defaultsVersion: 'latest',
          logsExtraction: expect.objectContaining({ delay: '9m' }),
        }),
        expect.anything()
      );
    });

    it('treats docs without a defaultsVersion as legacy format', async () => {
      mockStored({
        logsExtraction: { ...LEGACY_LOG_EXTRACTION_DEFAULTS, delay: '9m' },
      });

      const state = await client.init();

      expect(state.logsExtraction).toEqual({
        ...LATEST_LOG_EXTRACTION_DEFAULTS,
        delay: '9m',
      });
    });
  });

  describe('update', () => {
    it('throws when no global state exists', async () => {
      mockStored(undefined);

      await expect(client.update({ logsExtraction: { delay: '2m' } })).rejects.toThrow(
        SavedObjectsErrorHelpers.createGenericNotFoundError().message
      );
      expect(soClient.update).not.toHaveBeenCalled();
    });

    it('updates history snapshot interval and retention without clearing status or timestamps', async () => {
      mockStored({
        historySnapshot: {
          status: 'started',
          frequency: '24h',
          retentionDays: 30,
          lastExecutionTimestamp: '2026-01-01T00:00:00.000Z',
        },
        logsExtraction: { delay: '9m' },
      });

      const state = await client.update({
        historySnapshot: { frequency: '12h', retentionDays: 90 },
      });

      expect(soClient.update).toHaveBeenCalledWith(
        EntityStoreGlobalStateTypeName,
        soId,
        expect.objectContaining({
          historySnapshot: expect.objectContaining({
            status: 'started',
            frequency: '12h',
            retentionDays: 90,
            lastExecutionTimestamp: '2026-01-01T00:00:00.000Z',
          }),
          logsExtraction: { delay: '9m' },
        }),
        expect.objectContaining({ mergeAttributes: false })
      );
      expect(state.historySnapshot.frequency).toBe('12h');
      expect(state.historySnapshot.retentionDays).toBe(90);
      expect(state.historySnapshot.status).toBe('started');
      expect(state.historySnapshot.lastExecutionTimestamp).toBe('2026-01-01T00:00:00.000Z');
    });

    it('clears lastError when it is explicitly set to null', async () => {
      mockStored({
        historySnapshot: {
          status: 'started',
          frequency: '24h',
          retentionDays: 30,
          lastError: { message: 'previous failure', timestamp: '2026-01-01T00:00:00.000Z' },
        },
      });

      const state = await client.update({
        historySnapshot: { lastExecutionTimestamp: '2026-06-01T00:00:00.000Z', lastError: null },
      });

      expect(state.historySnapshot.lastError).toBeUndefined();
      expect(state.historySnapshot.lastExecutionTimestamp).toBe('2026-06-01T00:00:00.000Z');
      expect(state.historySnapshot.status).toBe('started');
      expect(soClient.update).toHaveBeenCalledWith(
        EntityStoreGlobalStateTypeName,
        soId,
        expect.objectContaining({
          historySnapshot: expect.not.objectContaining({ lastError: expect.anything() }),
        }),
        expect.anything()
      );
    });

    it('writes back a stored lastError message over the limit cut to the limit', async () => {
      mockStored(storedBy95);

      await client.update({});

      expect(soClient.update).toHaveBeenCalledWith(
        EntityStoreGlobalStateTypeName,
        soId,
        expect.objectContaining({
          defaultsVersion: 'latest',
          historySnapshot: expect.objectContaining({
            lastError: {
              message: 'x'.repeat(MAX_ERROR_MESSAGE_LENGTH),
              timestamp: '2026-12-01T00:00:00.000Z',
            },
          }),
        }),
        expect.anything()
      );
    });

    it('leaves history snapshot fields out of a partial update unchanged', async () => {
      mockStored({
        historySnapshot: {
          status: 'stopped',
          frequency: '12h',
          retentionDays: 90,
        },
      });

      const state = await client.update({ historySnapshot: { retentionDays: 15 } });

      expect(state.historySnapshot).toEqual(
        expect.objectContaining({
          status: 'stopped',
          frequency: '12h',
          retentionDays: 15,
        })
      );
    });

    it('merges the partial over the existing state and persists only overrides', async () => {
      mockStored({ logsExtraction: { delay: '9m', lookbackPeriod: '6h' } });

      const state = await client.update({ logsExtraction: { frequency: '5m' } });

      expect(soClient.update).toHaveBeenCalledWith(
        EntityStoreGlobalStateTypeName,
        soId,
        expect.objectContaining({
          logsExtraction: { delay: '9m', lookbackPeriod: '6h', frequency: '5m' },
        }),
        expect.objectContaining({ mergeAttributes: false })
      );
      expect(state.logsExtraction).toEqual({
        ...LATEST_LOG_EXTRACTION_DEFAULTS,
        delay: '9m',
        lookbackPeriod: '6h',
        frequency: '5m',
      });
    });

    it('preserves an explicitly-set value even when it equals the current default', async () => {
      mockStored({ logsExtraction: { delay: '9m' } });

      // '1m' is the default delay, but explicitly setting it pins it as an override so that
      // a future default change does not silently affect this store
      const state = await client.update({
        logsExtraction: { delay: LATEST_LOG_EXTRACTION_DEFAULTS.delay },
      });

      expect(soClient.update).toHaveBeenCalledWith(
        EntityStoreGlobalStateTypeName,
        soId,
        expect.objectContaining({ logsExtraction: { delay: '1m' } }),
        expect.objectContaining({ mergeAttributes: false })
      );
      expect(state.logsExtraction.delay).toBe(LATEST_LOG_EXTRACTION_DEFAULTS.delay);
    });

    it('stamps the overrides format on every write', async () => {
      mockStored({ defaultsVersion: 'legacy', logsExtraction: {} });

      await client.update({});

      expect(soClient.update).toHaveBeenCalledWith(
        EntityStoreGlobalStateTypeName,
        soId,
        expect.objectContaining({ defaultsVersion: 'latest' }),
        expect.anything()
      );
    });

    it('writes against the version it read, for optimistic concurrency', async () => {
      mockStored({ logsExtraction: { delay: '9m' } }, 'WzEsMV0=');

      await client.update({ logsExtraction: { frequency: '5m' } });

      expect(soClient.update).toHaveBeenCalledWith(
        EntityStoreGlobalStateTypeName,
        soId,
        expect.anything(),
        expect.objectContaining({ version: 'WzEsMV0=', mergeAttributes: false })
      );
    });

    it('retries the whole read-modify-write on version conflict', async () => {
      mockStored({ logsExtraction: { delay: '9m' } });
      soClient.update.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError(EntityStoreGlobalStateTypeName, soId)
      );

      const state = await client.update({ logsExtraction: { frequency: '5m' } });

      expect(soClient.get).toHaveBeenCalledTimes(2);
      expect(soClient.update).toHaveBeenCalledTimes(2);
      expect(state.logsExtraction.frequency).toBe('5m');
    });

    it('rejects with the conflict error when retries are exhausted', async () => {
      mockStored({ logsExtraction: { delay: '9m' } });
      soClient.update.mockRejectedValue(
        SavedObjectsErrorHelpers.createConflictError(EntityStoreGlobalStateTypeName, soId)
      );

      await expect(
        client.update({ logsExtraction: { frequency: '5m' } }, { retries: 2, minTimeout: 0 })
      ).rejects.toThrow('conflict');
    });
  });

  describe('data view index patterns', () => {
    const saved = ['logs-*', 'filebeat-*'];

    it('returns undefined when the list has not been saved yet', async () => {
      mockStored({ defaultsVersion: 'latest', logsExtraction: {} });

      await expect(client.findDataViewIndexPatterns()).resolves.toBeUndefined();
    });

    it('returns undefined when no global state exists', async () => {
      mockStored(undefined);

      await expect(client.findDataViewIndexPatterns()).resolves.toBeUndefined();
    });

    it('returns the saved list', async () => {
      mockStored({ defaultsVersion: 'latest', logsExtraction: {}, dataViewIndexPatterns: saved });

      await expect(client.findDataViewIndexPatterns()).resolves.toEqual(saved);
    });

    it('keeps the saved list when an unrelated field is updated', async () => {
      mockStored({ defaultsVersion: 'latest', logsExtraction: {}, dataViewIndexPatterns: saved });

      await client.update({ excludedUserNames: ['svc-account'] });

      expect(soClient.update).toHaveBeenCalledWith(
        EntityStoreGlobalStateTypeName,
        soId,
        expect.objectContaining({ dataViewIndexPatterns: saved }),
        expect.anything()
      );
    });

    it('replaces the saved list when a new one is given', async () => {
      mockStored({ defaultsVersion: 'latest', logsExtraction: {}, dataViewIndexPatterns: saved });

      await client.update({ dataViewIndexPatterns: ['metrics-*'] });

      expect(soClient.update).toHaveBeenCalledWith(
        EntityStoreGlobalStateTypeName,
        soId,
        expect.objectContaining({ dataViewIndexPatterns: ['metrics-*'] }),
        expect.anything()
      );
    });

    it('saves the list on a fresh install', async () => {
      mockStored(undefined);

      await client.init({ dataViewIndexPatterns: saved });

      expect(soClient.create).toHaveBeenCalledWith(
        EntityStoreGlobalStateTypeName,
        expect.objectContaining({ dataViewIndexPatterns: saved }),
        { id: soId }
      );
    });

    it('keeps the saved list when another entity type is installed', async () => {
      mockStored({ defaultsVersion: 'latest', logsExtraction: {}, dataViewIndexPatterns: saved });

      await client.init({ dataViewIndexPatterns: ['metrics-*'] });

      expect(soClient.update).toHaveBeenCalledWith(
        EntityStoreGlobalStateTypeName,
        soId,
        expect.objectContaining({ dataViewIndexPatterns: saved }),
        expect.anything()
      );
    });

    it('saves the list on re-init when none was saved before', async () => {
      mockStored({ defaultsVersion: 'latest', logsExtraction: {} });

      await client.init({ dataViewIndexPatterns: ['metrics-*'] });

      expect(soClient.update).toHaveBeenCalledWith(
        EntityStoreGlobalStateTypeName,
        soId,
        expect.objectContaining({ dataViewIndexPatterns: ['metrics-*'] }),
        expect.anything()
      );
    });

    describe('saveDataViewIndexPatternsIfMissing', () => {
      it('saves the list and returns true when none is saved yet', async () => {
        mockStored({ defaultsVersion: 'latest', logsExtraction: {} }, 'WzEsMV0=');

        await expect(client.saveDataViewIndexPatternsIfMissing(saved)).resolves.toBe(true);

        expect(soClient.update).toHaveBeenCalledWith(
          EntityStoreGlobalStateTypeName,
          soId,
          expect.objectContaining({ dataViewIndexPatterns: saved }),
          expect.objectContaining({ version: 'WzEsMV0=' })
        );
      });

      it('leaves a saved list alone and returns false', async () => {
        mockStored({
          defaultsVersion: 'latest',
          logsExtraction: {},
          dataViewIndexPatterns: ['metrics-*'],
        });

        await expect(client.saveDataViewIndexPatternsIfMissing(saved)).resolves.toBe(false);

        expect(soClient.update).not.toHaveBeenCalled();
      });

      it('throws when no global state exists', async () => {
        mockStored(undefined);

        await expect(client.saveDataViewIndexPatternsIfMissing(saved)).rejects.toThrow();
        expect(soClient.update).not.toHaveBeenCalled();
      });

      it('keeps the first list when a concurrent run saved one between the read and the write', async () => {
        soClient.get
          .mockResolvedValueOnce({
            id: soId,
            type: EntityStoreGlobalStateTypeName,
            attributes: { defaultsVersion: 'latest', logsExtraction: {} },
            version: 'v1',
            references: [],
          } as SavedObject<EntityStoreGlobalStateOverrides>)
          .mockResolvedValue({
            id: soId,
            type: EntityStoreGlobalStateTypeName,
            attributes: {
              defaultsVersion: 'latest',
              logsExtraction: {},
              dataViewIndexPatterns: ['metrics-*'],
            },
            version: 'v2',
            references: [],
          } as SavedObject<EntityStoreGlobalStateOverrides>);
        soClient.update.mockRejectedValueOnce(
          SavedObjectsErrorHelpers.createConflictError(EntityStoreGlobalStateTypeName, soId)
        );

        await expect(
          client.saveDataViewIndexPatternsIfMissing(saved, { retries: 2, minTimeout: 0 })
        ).resolves.toBe(false);

        expect(soClient.update).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('saved object id derivation', () => {
    it('uses the namespace to derive the saved object id for get and create calls', async () => {
      const space = 'team-a';
      const spaceSoId = `${EntityStoreGlobalStateTypeName}-${space}`;
      soClient.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          EntityStoreGlobalStateTypeName,
          spaceSoId
        )
      );
      client = new EntityStoreGlobalStateClient(soClient, space, loggerMock.create());

      await client.init();

      expect(soClient.get).toHaveBeenCalledWith(EntityStoreGlobalStateTypeName, spaceSoId);
      expect(soClient.create).toHaveBeenCalledWith(
        EntityStoreGlobalStateTypeName,
        expect.anything(),
        { id: spaceSoId }
      );
    });
  });
});
