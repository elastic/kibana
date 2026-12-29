/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import type { MockedLogger } from '@kbn/logging-mocks';
import type {
  RoundingState,
  SLOGlobalSettingsRepository,
} from '../global_settings/slo_global_settings_repository';
import { ensureRoundingSchedule } from './ensure_rounding_schedule';
import type { RoundingSchedule } from './rounding_schedule';

const NOW = new Date('2026-12-10T10:00:00.000Z');

const conflict = () =>
  SavedObjectsErrorHelpers.createConflictError(
    'slo-global-settings',
    'slo-global-settings-singleton'
  );

const aState = (state: Partial<RoundingState> = {}): RoundingState => ({
  requested: undefined,
  internal: {},
  version: undefined,
  ...state,
});

describe('ensureRoundingSchedule', () => {
  let repository: jest.Mocked<
    Pick<SLOGlobalSettingsRepository, 'getRoundingState' | 'saveInternal'>
  >;
  let logger: MockedLogger;
  let measure: jest.Mock;

  beforeEach(() => {
    repository = {
      getRoundingState: jest.fn().mockResolvedValue(aState()),
      saveInternal: jest.fn().mockResolvedValue(undefined),
    };
    logger = loggingSystemMock.createLogger();
    measure = jest.fn().mockResolvedValue({ hasDatedIndices: true, docsPerDay: 10_000_000 });
  });

  const ensureWithWrite = () => ensureRoundingSchedule({ repository, logger, measure, now: NOW });
  const ensure = async () => (await ensureWithWrite()).schedule;

  it('creates a schedule measured from the SLI data volume', async () => {
    const roundingSchedule = [
      { from: null, rounding: 'legacy' },
      { from: '2027-01-01T00:00:00.000Z', rounding: 'w' },
    ];

    await expect(ensure()).resolves.toEqual(roundingSchedule);
    expect(repository.saveInternal).toHaveBeenCalledWith(
      { defaultRounding: 'w', roundingSchedule },
      undefined
    );
  });

  it('uses the requested rounding and falls back to monthly when the volume is unknown', async () => {
    measure.mockResolvedValue({ hasDatedIndices: false, docsPerDay: undefined });
    repository.getRoundingState.mockResolvedValue(aState({ requested: 'daily', version: 'v2' }));

    await expect(ensure()).resolves.toEqual([{ from: null, rounding: 'd' }]);
    expect(repository.saveInternal).toHaveBeenCalledWith(
      { defaultRounding: 'M', roundingSchedule: [{ from: null, rounding: 'd' }] },
      'v2'
    );
  });

  it('does not write when the schedule already applies the requested rounding', async () => {
    repository.getRoundingState.mockResolvedValue(
      aState({
        internal: { defaultRounding: 'M', roundingSchedule: [{ from: null, rounding: 'M' }] },
        version: 'v1',
      })
    );

    await expect(ensureWithWrite()).resolves.toEqual({
      schedule: [{ from: null, rounding: 'M' }],
    });
    expect(measure).not.toHaveBeenCalled();
    expect(repository.saveInternal).not.toHaveBeenCalled();
  });

  it('warns and does not write when the schedule is full', async () => {
    const roundingSchedule: RoundingSchedule = Array.from({ length: 100 }, (_, index) => ({
      from: index === 0 ? null : new Date(Date.UTC(2026, 0, index)).toISOString(),
      rounding: index % 2 === 0 ? 'M' : 'w',
    }));
    repository.getRoundingState.mockResolvedValue(
      aState({ requested: 'daily', internal: { roundingSchedule }, version: 'v1' })
    );

    await expect(ensure()).resolves.toEqual(roundingSchedule);
    expect(repository.saveInternal).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('schedule is full'));
  });

  it('converges the schedule toward a changed rounding from the next UTC day', async () => {
    repository.getRoundingState.mockResolvedValue(
      aState({
        requested: 'weekly',
        internal: { defaultRounding: 'M', roundingSchedule: [{ from: null, rounding: 'M' }] },
        version: 'v3',
      })
    );
    const roundingSchedule = [
      { from: null, rounding: 'M' },
      { from: '2026-12-11T00:00:00.000Z', rounding: 'w' },
    ];

    await expect(ensure()).resolves.toEqual(roundingSchedule);
    expect(repository.saveInternal).toHaveBeenCalledWith(
      { defaultRounding: 'M', roundingSchedule },
      'v3'
    );
  });

  it('returns the replaced installer state and the version of its write', async () => {
    const previous = {
      defaultRounding: 'M' as const,
      roundingSchedule: [{ from: null, rounding: 'M' as const }],
    };
    repository.getRoundingState.mockResolvedValue(
      aState({ requested: 'weekly', internal: previous, version: 'v3' })
    );
    repository.saveInternal.mockResolvedValue('v4');

    await expect(ensureWithWrite()).resolves.toEqual({
      schedule: [
        { from: null, rounding: 'M' },
        { from: '2026-12-11T00:00:00.000Z', rounding: 'w' },
      ],
      write: { previous, version: 'v4' },
    });
  });

  it('re-reads and retries after a version conflict', async () => {
    const storedWith = (requested: RoundingState['requested'], version: string) =>
      aState({
        requested,
        internal: { roundingSchedule: [{ from: null, rounding: 'M' }] },
        version,
      });
    repository.getRoundingState
      .mockResolvedValueOnce(storedWith('weekly', 'v1'))
      .mockResolvedValueOnce(storedWith('daily', 'v2'));
    repository.saveInternal.mockRejectedValueOnce(conflict());

    await expect(ensure()).resolves.toEqual([
      { from: null, rounding: 'M' },
      { from: '2026-12-11T00:00:00.000Z', rounding: 'd' },
    ]);
    expect(repository.saveInternal).toHaveBeenCalledTimes(2);
    expect(repository.saveInternal).toHaveBeenLastCalledWith(expect.anything(), 'v2');
  });

  it('measures the volume once when creating the schedule is retried', async () => {
    repository.saveInternal.mockRejectedValueOnce(conflict());

    await ensure();

    expect(measure).toHaveBeenCalledTimes(1);
    expect(repository.saveInternal).toHaveBeenCalledTimes(2);
  });

  it('fails after repeated conflicts', async () => {
    repository.saveInternal.mockRejectedValue(conflict());

    await expect(ensure()).rejects.toThrow();
    expect(repository.saveInternal).toHaveBeenCalledTimes(3);
  });

  it('rethrows errors other than conflicts', async () => {
    repository.saveInternal.mockRejectedValue(new Error('boom'));

    await expect(ensure()).rejects.toThrow('boom');
    expect(repository.saveInternal).toHaveBeenCalledTimes(1);
  });
});
