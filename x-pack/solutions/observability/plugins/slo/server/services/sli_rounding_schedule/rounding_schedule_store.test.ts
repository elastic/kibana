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
import { RoundingScheduleStore } from './rounding_schedule_store';

const TYPE = 'slo-global-settings';
const ID = 'slo-global-settings-singleton';
const NOW = new Date('2026-12-10T10:00:00.000Z');

const aSavedObject = (attributes: object, version = 'v1') => ({
  id: ID,
  type: TYPE,
  references: [],
  attributes,
  version,
});

const notFound = () => SavedObjectsErrorHelpers.createGenericNotFoundError(TYPE, ID);
const conflict = () => SavedObjectsErrorHelpers.createConflictError(TYPE, ID);

describe('RoundingScheduleStore', () => {
  let soClient: jest.Mocked<SavedObjectsClientContract>;
  let logger: MockedLogger;
  let measure: jest.Mock;
  let store: RoundingScheduleStore;

  beforeEach(() => {
    soClient = savedObjectsClientMock.create();
    logger = loggingSystemMock.createLogger();
    measure = jest.fn().mockResolvedValue({ hasDatedIndices: true, docsPerDay: 10_000_000 });
    store = new RoundingScheduleStore(soClient, logger);
  });

  const ensure = () => store.ensureSchedule({ measure, now: NOW });

  describe('read', () => {
    it('returns no requested rounding and no schedule when nothing is stored', async () => {
      soClient.get.mockRejectedValueOnce(notFound());

      await expect(store.read()).resolves.toEqual({
        requested: undefined,
        internal: {},
        version: undefined,
      });
    });

    it('returns no requested rounding when the saved rounding was reset', async () => {
      soClient.get.mockResolvedValueOnce(aSavedObject({ sliIndexRounding: null }, 'v8'));

      await expect(store.read()).resolves.toEqual({
        requested: undefined,
        internal: {},
        version: 'v8',
      });
    });

    it('returns the stored rounding, schedule and saved object version', async () => {
      const internal = {
        automaticRounding: 'M',
        roundingSchedule: [{ from: null, rounding: 'M' }],
      };
      soClient.get.mockResolvedValueOnce(
        aSavedObject({ sliIndexRounding: { rounding: 'daily', updatedAt: 'x' }, internal }, 'v7')
      );

      await expect(store.read()).resolves.toEqual({
        requested: 'daily',
        internal,
        version: 'v7',
      });
    });

    it('throws on a malformed stored schedule', async () => {
      soClient.get.mockResolvedValueOnce(
        aSavedObject({ internal: { roundingSchedule: [{ from: '2027-01-01', rounding: 'M' }] } })
      );

      await expect(store.read()).rejects.toThrow('Invalid stored SLI index rounding schedule');
    });
  });

  describe('ensureSchedule', () => {
    it('creates the saved object with a schedule measured from the SLI data volume', async () => {
      soClient.get.mockRejectedValueOnce(notFound());

      await expect(ensure()).resolves.toEqual([
        { from: null, rounding: 'legacy' },
        { from: '2027-01-01T00:00:00.000Z', rounding: 'w' },
      ]);

      expect(soClient.create).toHaveBeenCalledWith(
        TYPE,
        {
          internal: {
            automaticRounding: 'w',
            roundingSchedule: [
              { from: null, rounding: 'legacy' },
              { from: '2027-01-01T00:00:00.000Z', rounding: 'w' },
            ],
          },
        },
        { id: ID, overwrite: false }
      );
    });

    it('uses the requested rounding and falls back to monthly when the volume is unknown', async () => {
      measure.mockResolvedValue({ hasDatedIndices: false, docsPerDay: undefined });
      soClient.get.mockResolvedValueOnce(
        aSavedObject({ sliIndexRounding: { rounding: 'daily', updatedAt: 'x' } }, 'v2')
      );

      await expect(ensure()).resolves.toEqual([{ from: null, rounding: 'd' }]);
      expect(soClient.update).toHaveBeenCalledWith(
        TYPE,
        ID,
        { internal: { automaticRounding: 'M', roundingSchedule: [{ from: null, rounding: 'd' }] } },
        { version: 'v2' }
      );
    });

    it('does not write when the schedule already applies the requested rounding', async () => {
      soClient.get.mockResolvedValueOnce(
        aSavedObject({
          internal: { automaticRounding: 'M', roundingSchedule: [{ from: null, rounding: 'M' }] },
        })
      );

      await expect(ensure()).resolves.toEqual([{ from: null, rounding: 'M' }]);
      expect(measure).not.toHaveBeenCalled();
      expect(soClient.update).not.toHaveBeenCalled();
      expect(soClient.create).not.toHaveBeenCalled();
    });

    it('warns and does not write when the schedule is full', async () => {
      const roundingSchedule = Array.from({ length: 100 }, (_, index) => ({
        from: index === 0 ? null : new Date(Date.UTC(2026, 0, index)).toISOString(),
        rounding: index % 2 === 0 ? 'M' : 'w',
      }));
      soClient.get.mockResolvedValueOnce(
        aSavedObject(
          { sliIndexRounding: { rounding: 'daily' }, internal: { roundingSchedule } },
          'v1'
        )
      );

      await expect(ensure()).resolves.toEqual(roundingSchedule);
      expect(soClient.update).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('schedule is full'));
    });

    it('converges the schedule toward a changed rounding from the next UTC day', async () => {
      soClient.get.mockResolvedValueOnce(
        aSavedObject(
          {
            sliIndexRounding: { rounding: 'weekly', updatedAt: 'x' },
            internal: { automaticRounding: 'M', roundingSchedule: [{ from: null, rounding: 'M' }] },
          },
          'v3'
        )
      );

      await expect(ensure()).resolves.toEqual([
        { from: null, rounding: 'M' },
        { from: '2026-12-11T00:00:00.000Z', rounding: 'w' },
      ]);
      expect(soClient.update).toHaveBeenCalledWith(
        TYPE,
        ID,
        {
          internal: {
            automaticRounding: 'M',
            roundingSchedule: [
              { from: null, rounding: 'M' },
              { from: '2026-12-11T00:00:00.000Z', rounding: 'w' },
            ],
          },
        },
        { version: 'v3' }
      );
    });

    it('re-reads and retries after a version conflict', async () => {
      const storedWith = (rounding: string, version: string) =>
        aSavedObject(
          {
            sliIndexRounding: { rounding, updatedAt: 'x' },
            internal: { roundingSchedule: [{ from: null, rounding: 'M' }] },
          },
          version
        );
      soClient.get
        .mockResolvedValueOnce(storedWith('weekly', 'v1'))
        .mockResolvedValueOnce(storedWith('daily', 'v2'));
      soClient.update.mockRejectedValueOnce(conflict());

      await expect(ensure()).resolves.toEqual([
        { from: null, rounding: 'M' },
        { from: '2026-12-11T00:00:00.000Z', rounding: 'd' },
      ]);
      expect(soClient.update).toHaveBeenCalledTimes(2);
      expect(soClient.update).toHaveBeenLastCalledWith(TYPE, ID, expect.anything(), {
        version: 'v2',
      });
    });

    it('measures the volume once when creating the schedule is retried', async () => {
      soClient.get.mockRejectedValue(notFound());
      soClient.create.mockRejectedValueOnce(conflict());

      await ensure();

      expect(measure).toHaveBeenCalledTimes(1);
      expect(soClient.create).toHaveBeenCalledTimes(2);
    });

    it('fails after repeated conflicts', async () => {
      soClient.get.mockRejectedValue(notFound());
      soClient.create.mockRejectedValue(conflict());

      await expect(ensure()).rejects.toThrow();
      expect(soClient.create).toHaveBeenCalledTimes(3);
    });

    it('rethrows errors other than conflicts', async () => {
      soClient.get.mockRejectedValue(notFound());
      soClient.create.mockRejectedValue(new Error('boom'));

      await expect(ensure()).rejects.toThrow('boom');
      expect(soClient.create).toHaveBeenCalledTimes(1);
    });
  });
});
