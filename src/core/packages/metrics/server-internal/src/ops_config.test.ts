/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { opsConfig, PROFILING_DIR_MAX_LENGTH } from './ops_config';

const validate = (eventLoopWatchdog: Record<string, unknown>) =>
  opsConfig.schema.validate({ cGroupOverrides: {}, eventLoopWatchdog }).eventLoopWatchdog;

describe('ops.eventLoopWatchdog config', () => {
  it('has defaults', () => {
    const config = opsConfig.schema.validate({ cGroupOverrides: {} }).eventLoopWatchdog;
    expect(config.enabled).toBe(false);
    expect(config.blockThreshold.asMilliseconds()).toBe(200);
    expect(config.startup.blockThreshold).toBeUndefined();
    expect(config.profiling.startAfter.asSeconds()).toBe(30);
    expect(config.profiling.maxDuration.asSeconds()).toBe(10);
    expect(config.profiling.cooldown.asMinutes()).toBe(1);
    expect(config.startup.profiling).toEqual({});
  });

  it('accepts all valid keys', () => {
    const config = validate({
      enabled: true,
      blockThreshold: '500ms',
      profiling: { startAfter: '20s', maxDuration: '5s', cooldown: '5m' },
      startup: {
        blockThreshold: '1s',
        profiling: { maxDuration: '8s', cooldown: '2m' },
      },
    });
    expect(config.enabled).toBe(true);
    expect(config.blockThreshold.asMilliseconds()).toBe(500);
    expect(config.startup.blockThreshold?.asMilliseconds()).toBe(1000);
    expect(config.profiling.startAfter.asSeconds()).toBe(20);
    expect(config.profiling.maxDuration.asSeconds()).toBe(5);
    expect(config.profiling.cooldown.asMinutes()).toBe(5);
    expect(config.startup.profiling.maxDuration?.asSeconds()).toBe(8);
    expect(config.startup.profiling.cooldown?.asMinutes()).toBe(2);
  });

  describe.each([
    ['blockThreshold', (value: string) => ({ blockThreshold: value })],
    ['startup.blockThreshold', (value: string) => ({ startup: { blockThreshold: value } })],
  ])('%s', (key, build) => {
    it.each(['200ms', '60s'])('accepts %s', (value) => {
      expect(() => validate(build(value))).not.toThrow();
    });

    it.each([
      ['199ms', 'Value must be equal to or greater than [PT0.2S]'],
      ['61s', 'Value must be equal to or less than [PT1M]'],
    ])('rejects %s', (value, message) => {
      expect(() => validate(build(value))).toThrow(`[eventLoopWatchdog.${key}]: ${message}`);
    });
  });

  describe('profiling.startAfter', () => {
    it.each(['500ms', '4m'])('accepts %s', (value) => {
      expect(() => validate({ profiling: { startAfter: value } })).not.toThrow();
    });

    it.each([
      ['499ms', 'Value must be equal to or greater than [PT0.5S]'],
      ['241s', 'Value must be equal to or less than [PT4M]'],
    ])('rejects %s', (value, message) => {
      expect(() => validate({ profiling: { startAfter: value } })).toThrow(
        `[eventLoopWatchdog.profiling.startAfter]: ${message}`
      );
    });

    // The per-phase values come from feature flags; this key sets both phases.
    it('is not a startup setting', () => {
      expect(() => validate({ startup: { profiling: { startAfter: '45s' } } })).toThrow(
        "[eventLoopWatchdog.startup.profiling.startAfter]: Additional properties are not allowed ('startAfter' was unexpected)"
      );
    });
  });

  describe.each([
    ['maxDuration', '2s', '10s', '1999ms', '11s', 'PT2S', 'PT10S'],
    ['cooldown', '10s', '24h', '9s', '25h', 'PT10S', 'PT24H'],
  ])('profiling.%s', (setting, min, max, belowMin, aboveMax, minIso, maxIso) => {
    describe.each([
      ['profiling', (value: string) => ({ profiling: { [setting]: value } })],
      ['startup.profiling', (value: string) => ({ startup: { profiling: { [setting]: value } } })],
    ])('under %s', (prefix, build) => {
      it.each([min, max])('accepts %s', (value) => {
        expect(() => validate(build(value))).not.toThrow();
      });

      it.each([
        [belowMin, `Value must be equal to or greater than [${minIso}]`],
        [aboveMax, `Value must be equal to or less than [${maxIso}]`],
      ])('rejects %s', (value, message) => {
        expect(() => validate(build(value))).toThrow(
          `[eventLoopWatchdog.${prefix}.${setting}]: ${message}`
        );
      });
    });
  });

  // Config doesn't compare startAfter with blockThreshold; the profiler starts at whichever is later.
  it('accepts a startAfter below the blockThreshold', () => {
    expect(() =>
      validate({
        blockThreshold: '60s',
        profiling: { startAfter: '500ms' },
        startup: { blockThreshold: '60s' },
      })
    ).not.toThrow();
  });

  describe('profiling.dir', () => {
    it('is unset by default', () => {
      expect(validate({}).profiling.dir).toBeUndefined();
    });

    it('accepts 1 to PROFILING_DIR_MAX_LENGTH characters', () => {
      expect(validate({ profiling: { dir: '/' } }).profiling.dir).toBe('/');
      const max = `/${'a'.repeat(PROFILING_DIR_MAX_LENGTH - 1)}`;
      expect(validate({ profiling: { dir: max } }).profiling.dir).toBe(max);
    });

    it('rejects an empty string', () => {
      expect(() => validate({ profiling: { dir: '' } })).toThrow(
        '[eventLoopWatchdog.profiling.dir]: value has length [0] but it must have a minimum length of [1].'
      );
    });

    it('rejects more than PROFILING_DIR_MAX_LENGTH characters', () => {
      expect(() =>
        validate({ profiling: { dir: `/${'a'.repeat(PROFILING_DIR_MAX_LENGTH)}` } })
      ).toThrow(
        `[eventLoopWatchdog.profiling.dir]: value has length [${
          PROFILING_DIR_MAX_LENGTH + 1
        }] but it must have a maximum length of [${PROFILING_DIR_MAX_LENGTH}].`
      );
    });

    it('is not a startup setting', () => {
      expect(() => validate({ startup: { profiling: { dir: '/a' } } })).toThrow(
        "[eventLoopWatchdog.startup.profiling.dir]: Additional properties are not allowed ('dir' was unexpected)"
      );
    });
  });

  it('leaves unset startup.profiling settings undefined', () => {
    const config = validate({ startup: { profiling: { cooldown: '2m' } } });
    expect(config.startup.profiling.cooldown?.asMinutes()).toBe(2);
    expect(config.startup.profiling.maxDuration).toBeUndefined();
  });

  it('rejects a heartbeatInterval key', () => {
    expect(() => validate({ heartbeatInterval: '50ms' })).toThrow(
      "[eventLoopWatchdog.heartbeatInterval]: Additional properties are not allowed ('heartbeatInterval' was unexpected)"
    );
  });
});
