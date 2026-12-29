/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import type { MockedLogger } from '@kbn/logging-mocks';
import type { StoredSLOGlobalSettings } from '../../domain/models';
import { DefaultSLOGlobalSettingsRepository } from './slo_global_settings_repository';

const UPDATED_AT = '2026-11-24T10:00:00.000Z';

const aSavedObject = (
  attributes: StoredSLOGlobalSettings & { internal?: object },
  version?: string
) => ({
  id: 'slo-global-settings-singleton',
  type: 'slo-global-settings',
  references: [],
  attributes,
  version,
});

describe('DefaultSLOGlobalSettingsRepository', () => {
  let soClient: jest.Mocked<SavedObjectsClientContract>;
  let logger: MockedLogger;
  let repository: DefaultSLOGlobalSettingsRepository;

  beforeEach(() => {
    soClient = savedObjectsClientMock.create();
    logger = loggingSystemMock.createLogger();
    repository = new DefaultSLOGlobalSettingsRepository(soClient, logger);
  });

  describe('get', () => {
    it('returns no settings when the saved object does not exist', async () => {
      soClient.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          'slo-global-settings',
          'slo-global-settings-singleton'
        )
      );

      await expect(repository.get()).resolves.toEqual({});
      expect(soClient.get).toHaveBeenCalledWith(
        'slo-global-settings',
        'slo-global-settings-singleton'
      );
    });

    it('returns the stored settings with their dates decoded', async () => {
      soClient.get.mockResolvedValueOnce(
        aSavedObject({ sliRetention: { enabled: true, periodDays: 200, updatedAt: UPDATED_AT } })
      );

      await expect(repository.get()).resolves.toEqual({
        sliRetention: { enabled: true, periodDays: 200, updatedAt: new Date(UPDATED_AT) },
      });
    });

    it('returns the stored SLI index rounding', async () => {
      soClient.get.mockResolvedValueOnce(
        aSavedObject({ sliIndexRounding: { rounding: 'daily', updatedAt: UPDATED_AT } })
      );

      await expect(repository.get()).resolves.toEqual({
        sliIndexRounding: { rounding: 'daily', updatedAt: new Date(UPDATED_AT) },
      });
    });

    it('returns no settings when the stored rounding is unknown', async () => {
      soClient.get.mockResolvedValueOnce({
        ...aSavedObject({}),
        attributes: { sliIndexRounding: { rounding: 'hourly', updatedAt: UPDATED_AT } },
      });

      await expect(repository.get()).resolves.toEqual({});
    });

    it('returns a stored value outside the current input bounds', async () => {
      soClient.get.mockResolvedValueOnce(
        aSavedObject({ sliRetention: { enabled: true, periodDays: 30, updatedAt: UPDATED_AT } })
      );

      await expect(repository.get()).resolves.toEqual({
        sliRetention: { enabled: true, periodDays: 30, updatedAt: new Date(UPDATED_AT) },
      });
    });

    it('returns no settings and logs a warning when the stored settings are invalid', async () => {
      soClient.get.mockResolvedValueOnce(
        aSavedObject({ sliRetention: { enabled: true, periodDays: 0, updatedAt: UPDATED_AT } })
      );

      await expect(repository.get()).resolves.toEqual({});
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Invalid stored global SLO settings')
      );
    });

    it('rethrows other errors', async () => {
      soClient.get.mockRejectedValueOnce(new Error('boom'));

      await expect(repository.get()).rejects.toThrow('boom');
    });
  });

  describe('getWithInternal', () => {
    const roundingSchedule = [
      { from: null, rounding: 'legacy' },
      { from: '2027-01-01T00:00:00.000Z', rounding: 'M' },
    ];

    it('returns the stored settings, default rounding and rounding schedule from one read', async () => {
      soClient.get.mockResolvedValueOnce(
        aSavedObject({
          sliIndexRounding: { rounding: 'daily', updatedAt: UPDATED_AT },
          internal: { defaultRounding: 'w', roundingSchedule },
        })
      );

      await expect(repository.getWithInternal()).resolves.toEqual({
        settings: { sliIndexRounding: { rounding: 'daily', updatedAt: new Date(UPDATED_AT) } },
        internal: { defaultRounding: 'w', roundingSchedule },
      });
      expect(soClient.get).toHaveBeenCalledTimes(1);
    });

    it('returns nothing when the saved object does not exist', async () => {
      soClient.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          'slo-global-settings',
          'slo-global-settings-singleton'
        )
      );

      await expect(repository.getWithInternal()).resolves.toEqual({ settings: {}, internal: {} });
    });

    it('returns no schedule and logs a warning when the stored schedule is invalid', async () => {
      soClient.get.mockResolvedValueOnce(
        aSavedObject({
          internal: { defaultRounding: 'd', roundingSchedule: [{ from: 'x', rounding: 'M' }] },
        })
      );

      await expect(repository.getWithInternal()).resolves.toEqual({
        settings: {},
        internal: { defaultRounding: 'd', roundingSchedule: undefined },
      });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Invalid stored SLI index rounding schedule')
      );
    });

    it('returns no default rounding and logs a warning when it is invalid', async () => {
      soClient.get.mockResolvedValueOnce(
        aSavedObject({ internal: { defaultRounding: 'y', roundingSchedule } })
      );

      await expect(repository.getWithInternal()).resolves.toEqual({
        settings: {},
        internal: { defaultRounding: undefined, roundingSchedule },
      });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Invalid stored default SLI index rounding')
      );
    });
  });

  describe('getRoundingState', () => {
    it('returns no requested rounding and no installer state when nothing is stored', async () => {
      soClient.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          'slo-global-settings',
          'slo-global-settings-singleton'
        )
      );

      await expect(repository.getRoundingState()).resolves.toEqual({
        requested: undefined,
        internal: {},
        version: undefined,
      });
    });

    it('returns the requested rounding, the installer state and the saved object version', async () => {
      const internal = { defaultRounding: 'M', roundingSchedule: [{ from: null, rounding: 'M' }] };
      soClient.get.mockResolvedValueOnce(
        aSavedObject(
          { sliIndexRounding: { rounding: 'daily', updatedAt: UPDATED_AT }, internal },
          'v7'
        )
      );

      await expect(repository.getRoundingState()).resolves.toEqual({
        requested: 'daily',
        internal,
        version: 'v7',
      });
    });

    it('throws on an invalid stored schedule', async () => {
      soClient.get.mockResolvedValueOnce(
        aSavedObject({ internal: { roundingSchedule: [{ from: '2027-01-01', rounding: 'M' }] } })
      );

      await expect(repository.getRoundingState()).rejects.toThrow(
        'Invalid stored SLI index rounding schedule'
      );
    });
  });

  describe('saveInternal', () => {
    const internal = { defaultRounding: 'w' as const, roundingSchedule: [] };

    it('creates the saved object without overwriting when none was read', async () => {
      soClient.create.mockResolvedValueOnce({ version: 'v1' } as never);

      await expect(repository.saveInternal(internal, undefined)).resolves.toBe('v1');

      expect(soClient.create).toHaveBeenCalledWith(
        'slo-global-settings',
        { internal },
        { id: 'slo-global-settings-singleton', overwrite: false }
      );
      expect(soClient.update).not.toHaveBeenCalled();
    });

    it('updates only the installer state of the saved object version read', async () => {
      soClient.update.mockResolvedValueOnce({ version: 'v4' } as never);

      await expect(repository.saveInternal(internal, 'v3')).resolves.toBe('v4');

      expect(soClient.update).toHaveBeenCalledWith(
        'slo-global-settings',
        'slo-global-settings-singleton',
        { internal },
        { version: 'v3' }
      );
      expect(soClient.create).not.toHaveBeenCalled();
    });
  });

  describe('save', () => {
    beforeEach(() => {
      jest.useFakeTimers().setSystemTime(new Date(UPDATED_AT));
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('writes the given blocks stamped with the current date as a partial update with upsert', async () => {
      const expected = { sliRetention: { enabled: true, periodDays: 200, updatedAt: UPDATED_AT } };
      soClient.update.mockResolvedValueOnce(aSavedObject(expected));

      await expect(
        repository.save({ sliRetention: { enabled: true, periodDays: 200 } })
      ).resolves.toEqual({
        sliRetention: { enabled: true, periodDays: 200, updatedAt: new Date(UPDATED_AT) },
      });

      expect(soClient.update).toHaveBeenCalledWith(
        'slo-global-settings',
        'slo-global-settings-singleton',
        expected,
        { upsert: expected }
      );
    });

    it('writes only the SLI index rounding block when it is the only one given', async () => {
      const expected = { sliIndexRounding: { rounding: 'weekly' as const, updatedAt: UPDATED_AT } };
      soClient.update.mockResolvedValueOnce(aSavedObject(expected));

      await expect(repository.save({ sliIndexRounding: { rounding: 'weekly' } })).resolves.toEqual({
        sliIndexRounding: { rounding: 'weekly', updatedAt: new Date(UPDATED_AT) },
      });

      expect(soClient.update).toHaveBeenCalledWith(
        'slo-global-settings',
        'slo-global-settings-singleton',
        expected,
        { upsert: expected }
      );
    });

    it('writes both blocks with the same date', async () => {
      const expected = {
        sliRetention: { enabled: false, periodDays: 365, updatedAt: UPDATED_AT },
        sliIndexRounding: { rounding: 'monthly' as const, updatedAt: UPDATED_AT },
      };
      soClient.update.mockResolvedValueOnce(aSavedObject(expected));

      await repository.save({
        sliRetention: { enabled: false, periodDays: 365 },
        sliIndexRounding: { rounding: 'monthly' },
      });

      expect(soClient.update).toHaveBeenCalledWith(
        'slo-global-settings',
        'slo-global-settings-singleton',
        expected,
        { upsert: expected }
      );
    });
  });
});
