/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { stateSchemaByVersion } from './task_state';

const v1 = stateSchemaByVersion[1];
const v2 = stateSchemaByVersion[2];
const v3 = stateSchemaByVersion[3];

describe('stateSchemaByVersion[1]', () => {
  const { up, schema } = v1;

  describe('up()', () => {
    it('maps previousStartedAt string to eventWatermark', () => {
      const result = up({ previousStartedAt: '2026-01-22T07:30:00.000Z' });
      expect(result).toEqual({ eventWatermark: '2026-01-22T07:30:00.000Z' });
    });

    it('returns undefined eventWatermark when state is empty', () => {
      const result = up({});
      expect(result).toEqual({ eventWatermark: undefined });
    });

    it('returns undefined eventWatermark when previousStartedAt is not a string', () => {
      const result = up({ previousStartedAt: 42 });
      expect(result).toEqual({ eventWatermark: undefined });
    });

    it('passes through an existing eventWatermark when state already has it', () => {
      const result = up({ eventWatermark: '2026-01-22T07:30:00.000Z' });
      expect(result).toEqual({ eventWatermark: '2026-01-22T07:30:00.000Z' });
    });

    it('prefers eventWatermark over previousStartedAt when both are present', () => {
      const result = up({
        eventWatermark: '2026-01-22T07:45:00.000Z',
        previousStartedAt: '2026-01-22T07:30:00.000Z',
      });
      expect(result).toEqual({ eventWatermark: '2026-01-22T07:45:00.000Z' });
    });
  });

  describe('schema', () => {
    it('validates a state object with a string eventWatermark', () => {
      const result = schema.validate({ eventWatermark: '2026-01-22T07:30:00.000Z' });
      expect(result.eventWatermark).toBe('2026-01-22T07:30:00.000Z');
    });

    it('validates a state object without eventWatermark', () => {
      const result = schema.validate({});
      expect(result.eventWatermark).toBeUndefined();
    });

    it('rejects a state with a string longer than 64 characters', () => {
      const longString = 'a'.repeat(65);
      expect(() => schema.validate({ eventWatermark: longString })).toThrow();
    });

    it('validates after up() from a blank state', () => {
      const migrated = up({});
      const result = schema.validate(migrated);
      expect(result.eventWatermark).toBeUndefined();
    });

    it('validates after up() from a previousStartedAt state', () => {
      const migrated = up({ previousStartedAt: '2026-01-22T07:30:00.000Z' });
      const result = schema.validate(migrated);
      expect(result.eventWatermark).toBe('2026-01-22T07:30:00.000Z');
    });
  });
});

describe('stateSchemaByVersion[2]', () => {
  const { up, schema } = v2;

  describe('up()', () => {
    it('preserves eventWatermark and defaults stuckTicks to 0 when absent', () => {
      const result = up({ eventWatermark: '2026-01-22T07:30:00.000Z' });
      expect(result).toEqual({ eventWatermark: '2026-01-22T07:30:00.000Z', stuckTicks: 0 });
    });

    it('preserves a numeric stuckTicks value', () => {
      const result = up({ eventWatermark: '2026-01-22T07:30:00.000Z', stuckTicks: 5 });
      expect(result).toEqual({ eventWatermark: '2026-01-22T07:30:00.000Z', stuckTicks: 5 });
    });

    it('defaults stuckTicks to 0 when value is not a number', () => {
      const result = up({ eventWatermark: '2026-01-22T07:30:00.000Z', stuckTicks: 'bad' });
      expect(result).toEqual({ eventWatermark: '2026-01-22T07:30:00.000Z', stuckTicks: 0 });
    });

    it('returns undefined eventWatermark and stuckTicks 0 for empty state', () => {
      const result = up({});
      expect(result).toEqual({ eventWatermark: undefined, stuckTicks: 0 });
    });

    it('returns undefined eventWatermark when eventWatermark is not a string', () => {
      const result = up({ eventWatermark: 42 });
      expect(result).toEqual({ eventWatermark: undefined, stuckTicks: 0 });
    });
  });

  describe('schema', () => {
    it('validates a full state object', () => {
      const result = schema.validate({
        eventWatermark: '2026-01-22T07:30:00.000Z',
        stuckTicks: 3,
      });
      expect(result.eventWatermark).toBe('2026-01-22T07:30:00.000Z');
      expect(result.stuckTicks).toBe(3);
    });

    it('defaults stuckTicks to 0 when absent', () => {
      const result = schema.validate({ eventWatermark: '2026-01-22T07:30:00.000Z' });
      expect(result.stuckTicks).toBe(0);
    });

    it('rejects a negative stuckTicks', () => {
      expect(() => schema.validate({ stuckTicks: -1 })).toThrow();
    });

    it('rejects an eventWatermark longer than 64 characters', () => {
      const longString = 'a'.repeat(65);
      expect(() => schema.validate({ eventWatermark: longString })).toThrow();
    });

    it('validates after up() from a blank state (v1 → v2)', () => {
      const v1Migrated = v1.up({});
      const v2Migrated = up(v1Migrated);
      const result = schema.validate(v2Migrated);
      expect(result.eventWatermark).toBeUndefined();
      expect(result.stuckTicks).toBe(0);
    });

    it('validates after up() from a previousStartedAt state (v1 → v2)', () => {
      const v1Migrated = v1.up({ previousStartedAt: '2026-01-22T07:30:00.000Z' });
      const v2Migrated = up(v1Migrated);
      const result = schema.validate(v2Migrated);
      expect(result.eventWatermark).toBe('2026-01-22T07:30:00.000Z');
      expect(result.stuckTicks).toBe(0);
    });

    it('preserves eventWatermark when Task Manager re-runs v1.up on v1 state (v1 → v2)', () => {
      const v1State = { eventWatermark: '2026-01-22T07:30:00.000Z' };
      const v1Reapplied = v1.up(v1State);
      const v2Migrated = up(v1Reapplied);
      const result = schema.validate(v2Migrated);
      expect(result.eventWatermark).toBe('2026-01-22T07:30:00.000Z');
      expect(result.stuckTicks).toBe(0);
    });
  });
});

describe('stateSchemaByVersion[3]', () => {
  describe('up()', () => {
    it('preserves eventWatermark and stuckTicks and defaults backoffTicks and windowShrinkLevel to 0 when absent', () => {
      const result = v3.up({ eventWatermark: '2026-01-22T07:30:00.000Z', stuckTicks: 4 });
      expect(result).toEqual({
        eventWatermark: '2026-01-22T07:30:00.000Z',
        stuckTicks: 4,
        backoffTicks: 0,
        windowShrinkLevel: 0,
      });
    });

    it('preserves numeric backoffTicks and windowShrinkLevel values (idempotent re-application)', () => {
      const state = {
        eventWatermark: '2026-01-22T07:30:00.000Z',
        stuckTicks: 2,
        backoffTicks: 6,
        windowShrinkLevel: 3,
      };
      expect(v3.up(v3.up(state))).toEqual(state);
    });

    it('defaults stuckTicks, backoffTicks, and windowShrinkLevel to 0 when values are not numbers', () => {
      const result = v3.up({
        eventWatermark: '2026-01-22T07:30:00.000Z',
        stuckTicks: 'bad',
        backoffTicks: 'bad',
        windowShrinkLevel: 'bad',
      });
      expect(result).toEqual({
        eventWatermark: '2026-01-22T07:30:00.000Z',
        stuckTicks: 0,
        backoffTicks: 0,
        windowShrinkLevel: 0,
      });
    });

    it('sanitizes negative, NaN, Infinity, fractional, and oversized values in up()', () => {
      expect(
        v3.up({
          eventWatermark: 'a'.repeat(65),
          stuckTicks: -5,
          backoffTicks: Number.NaN,
        })
      ).toEqual({
        eventWatermark: undefined,
        stuckTicks: 0,
        backoffTicks: 0,
        windowShrinkLevel: 0,
      });

      expect(
        v3.up({
          eventWatermark: '2026-01-22T07:30:00.000Z',
          stuckTicks: Number.POSITIVE_INFINITY,
          backoffTicks: 3.9,
          windowShrinkLevel: 1.5,
        })
      ).toEqual({
        eventWatermark: '2026-01-22T07:30:00.000Z',
        stuckTicks: 0,
        backoffTicks: 3,
        windowShrinkLevel: 1,
      });
    });

    it('preserves transientFailingSince and lastTransientHaltAt strings (idempotent re-application)', () => {
      const state = {
        eventWatermark: '2026-01-22T07:30:00.000Z',
        stuckTicks: 0,
        backoffTicks: 4,
        windowShrinkLevel: 0,
        transientFailingSince: '2026-01-21T07:30:00.000Z',
        lastTransientHaltAt: '2026-01-22T07:29:00.000Z',
      };
      expect(v3.up(v3.up(state))).toEqual(state);
    });

    it('drops non-string and oversized transientFailingSince and lastTransientHaltAt in up()', () => {
      expect(
        v3.up({ transientFailingSince: 12345, lastTransientHaltAt: 'a'.repeat(65) })
      ).toMatchObject({ transientFailingSince: undefined, lastTransientHaltAt: undefined });
    });

    it('returns undefined eventWatermark and 0 counters for empty state', () => {
      expect(v3.up({})).toEqual({
        eventWatermark: undefined,
        stuckTicks: 0,
        backoffTicks: 0,
        windowShrinkLevel: 0,
      });
    });
  });

  describe('schema', () => {
    it('validates a full v3 state object', () => {
      const result = v3.schema.validate({
        eventWatermark: '2026-01-22T07:30:00.000Z',
        stuckTicks: 3,
        backoffTicks: 5,
        windowShrinkLevel: 2,
      });
      expect(result).toEqual({
        eventWatermark: '2026-01-22T07:30:00.000Z',
        stuckTicks: 3,
        backoffTicks: 5,
        windowShrinkLevel: 2,
      });
    });

    it('defaults stuckTicks, backoffTicks, and windowShrinkLevel to 0 when absent', () => {
      const result = v3.schema.validate({ eventWatermark: '2026-01-22T07:30:00.000Z' });
      expect(result.stuckTicks).toBe(0);
      expect(result.backoffTicks).toBe(0);
      expect(result.windowShrinkLevel).toBe(0);
    });

    it('rejects negative backoffTicks, stuckTicks, or windowShrinkLevel', () => {
      expect(() => v3.schema.validate({ backoffTicks: -1 })).toThrow();
      expect(() => v3.schema.validate({ stuckTicks: -1 })).toThrow();
      expect(() => v3.schema.validate({ windowShrinkLevel: -1 })).toThrow();
    });

    it('validates transientFailingSince and lastTransientHaltAt when present and leaves them undefined when absent', () => {
      const streak = {
        transientFailingSince: '2026-01-21T07:30:00.000Z',
        lastTransientHaltAt: '2026-01-22T07:29:00.000Z',
      };
      expect(v3.schema.validate(streak)).toEqual(expect.objectContaining(streak));

      const result = v3.schema.validate({ eventWatermark: '2026-01-22T07:30:00.000Z' });
      expect(result.transientFailingSince).toBeUndefined();
      expect(result.lastTransientHaltAt).toBeUndefined();
    });

    it('rejects transientFailingSince or lastTransientHaltAt longer than 64 characters', () => {
      expect(() => v3.schema.validate({ transientFailingSince: 'a'.repeat(65) })).toThrow();
      expect(() => v3.schema.validate({ lastTransientHaltAt: 'a'.repeat(65) })).toThrow();
    });

    it('validates chained migration from previousStartedAt (v1 → v2 → v3)', () => {
      const v1Migrated = v1.up({ previousStartedAt: '2026-01-22T07:30:00.000Z' });
      const v2Migrated = v2.up(v1Migrated);
      const v3Migrated = v3.up(v2Migrated);
      const result = v3.schema.validate(v3Migrated);
      expect(result).toEqual({
        eventWatermark: '2026-01-22T07:30:00.000Z',
        stuckTicks: 0,
        backoffTicks: 0,
        windowShrinkLevel: 0,
      });
    });

    it('validates when Task Manager re-runs v2.up then v3.up on v2 state (v2 → v3)', () => {
      const v2State = { eventWatermark: '2026-01-22T07:30:00.000Z', stuckTicks: 7 };
      const v2Reapplied = v2.up(v2State);
      const v3Migrated = v3.up(v2Reapplied);
      const result = v3.schema.validate(v3Migrated);
      expect(result).toEqual({
        eventWatermark: '2026-01-22T07:30:00.000Z',
        stuckTicks: 7,
        backoffTicks: 0,
        windowShrinkLevel: 0,
      });
    });
  });
});
