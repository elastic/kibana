/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Frequency } from '@kbn/rrule';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { isUnrecoverableError } from '@kbn/task-manager-plugin/server';
import type { RuleSchedule } from '../../../common';
import { asErr, asOk } from '../../lib/result_type';
import { ErrorWithType, CLUSTER_BLOCK_EXCEPTION } from '../../lib/error_with_type';
import { getSchedule } from './get_schedule';

const mockLogger = loggingSystemMock.createLogger();
const ruleId = 'rule-1';
const spaceId = 'default';
const now = new Date('2026-01-01T10:00:00.000Z');

const rruleSchedule: RuleSchedule = {
  rrule: { freq: Frequency.DAILY, interval: 1, tzid: 'UTC', byhour: [9], byminute: [0] },
};
const mockGenericError = new Error('Something went wrong');
const mockEsUnavailableError = SavedObjectsErrorHelpers.createGenericNotFoundEsUnavailableError(
  'alert',
  ruleId
);
const mockClusterBlockError = new ErrorWithType({
  type: CLUSTER_BLOCK_EXCEPTION,
  message: 'Index is blocked',
});

describe('getSchedule', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(now);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns the rule schedule when the run succeeded', () => {
    expect(
      getSchedule({ schedule: asOk(rruleSchedule), ruleId, spaceId, logger: mockLogger })
    ).toEqual({ schedule: rruleSchedule });
  });

  it('throws an unrecoverable error when the rule is gone', () => {
    const error = SavedObjectsErrorHelpers.createGenericNotFoundError('alert', ruleId);

    expect.assertions(1);
    try {
      getSchedule({ schedule: asErr(error), ruleId, spaceId, logger: mockLogger });
    } catch (e) {
      expect(isUnrecoverableError(e)).toBe(true);
    }
  });

  describe('interval schedules', () => {
    const taskSchedule = { interval: '10m' };

    it('retries on the task interval', () => {
      expect(
        getSchedule({
          schedule: asErr(mockGenericError),
          taskSchedule,
          ruleId,
          spaceId,
          logger: mockLogger,
        })
      ).toEqual({ schedule: { interval: '10m' } });
    });

    it('retries sooner on ES connectivity errors', () => {
      expect(
        getSchedule({
          schedule: asErr(mockEsUnavailableError),
          taskSchedule,
          ruleId,
          spaceId,
          logger: mockLogger,
        })
      ).toEqual({ schedule: { interval: '5m' } });
    });

    it('keeps a shorter interval on ES connectivity errors', () => {
      expect(
        getSchedule({
          schedule: asErr(mockEsUnavailableError),
          taskSchedule: { interval: '1m' },
          ruleId,
          spaceId,
          logger: mockLogger,
        })
      ).toEqual({ schedule: { interval: '1m' } });
    });

    it('retries after 1m on cluster block errors', () => {
      expect(
        getSchedule({
          schedule: asErr(mockClusterBlockError),
          taskSchedule,
          ruleId,
          spaceId,
          logger: mockLogger,
        })
      ).toEqual({ schedule: { interval: '1m' } });
    });

    it('falls back to 5m when the task has no schedule', () => {
      expect(
        getSchedule({ schedule: asErr(mockGenericError), ruleId, spaceId, logger: mockLogger })
      ).toEqual({ schedule: { interval: '5m' } });
    });
  });

  describe('rrule schedules', () => {
    it('keeps the rrule on other errors', () => {
      expect(
        getSchedule({
          schedule: asErr(mockGenericError),
          taskSchedule: rruleSchedule,
          ruleId,
          spaceId,
          logger: mockLogger,
        })
      ).toEqual({ schedule: rruleSchedule });
    });

    it('retries once after 5m on ES connectivity errors, keeping the rrule', () => {
      expect(
        getSchedule({
          schedule: asErr(mockEsUnavailableError),
          taskSchedule: rruleSchedule,
          ruleId,
          spaceId,
          logger: mockLogger,
        })
      ).toEqual({ runAt: new Date('2026-01-01T10:05:00.000Z') });
    });

    it('retries once after 1m on cluster block errors, keeping the rrule', () => {
      expect(
        getSchedule({
          schedule: asErr(mockClusterBlockError),
          taskSchedule: rruleSchedule,
          ruleId,
          spaceId,
          logger: mockLogger,
        })
      ).toEqual({ runAt: new Date('2026-01-01T10:01:00.000Z') });
    });
  });
});
