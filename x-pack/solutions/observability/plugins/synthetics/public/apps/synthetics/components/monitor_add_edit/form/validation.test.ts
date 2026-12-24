/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HTTPFields, BrowserFields, MonitorFields } from '../types';
import { ConfigKey, MonitorTypeEnum, ScheduleUnit } from '../types';
import { hasConfiguredProcessors, parseProcessorsJSON, validate } from './validation';

describe('[Monitor Management] validation', () => {
  const commonPropsValid: Partial<MonitorFields> = {
    [ConfigKey.SCHEDULE]: { number: '5', unit: ScheduleUnit.MINUTES },
    [ConfigKey.TIMEOUT]: '3m',
  };

  describe('HTTP', () => {
    const httpPropsValid: Partial<HTTPFields> = {
      ...commonPropsValid,
      [ConfigKey.RESPONSE_STATUS_CHECK]: ['200', '204'],
      [ConfigKey.RESPONSE_HEADERS_CHECK]: { 'Content-Type': 'application/json' },
      [ConfigKey.REQUEST_HEADERS_CHECK]: { 'Accept-Language': 'en-GB,en-US;q=0.9,en;q=0.8' },
      [ConfigKey.MAX_REDIRECTS]: '3',
      [ConfigKey.URLS]: 'https:// example-url.com',
    };

    it('should return false for all valid props', () => {
      const validators = validate[MonitorTypeEnum.HTTP];
      const keysToValidate = [
        ConfigKey.SCHEDULE,
        ConfigKey.TIMEOUT,
        ConfigKey.RESPONSE_STATUS_CHECK,
        ConfigKey.RESPONSE_HEADERS_CHECK,
        ConfigKey.REQUEST_HEADERS_CHECK,
        ConfigKey.MAX_REDIRECTS,
        ConfigKey.URLS,
      ];
      const validatorFns = keysToValidate.map((key) => validators[key]);
      const result = validatorFns.map((fn) => fn?.(httpPropsValid) ?? true);

      expect(result).not.toEqual(expect.arrayContaining([true]));
    });
  });

  describe.each([[ConfigKey.SOURCE_INLINE, 'step(() => {});']])('Browser', (configKey, value) => {
    const browserProps: Partial<BrowserFields> = {
      ...commonPropsValid,
      [ConfigKey.MONITOR_TYPE]: MonitorTypeEnum.BROWSER,
      [ConfigKey.TIMEOUT]: null,
      [ConfigKey.URLS]: null,
      [ConfigKey.PORT]: null,
      [configKey]: value,
    };

    it('should return false for all valid props', () => {
      const validators = validate[MonitorTypeEnum.BROWSER];
      const keysToValidate = [ConfigKey.SCHEDULE, ConfigKey.TIMEOUT, configKey];
      const validatorFns = keysToValidate.map((key) => validators[key]);
      const result = validatorFns.map((fn) => fn?.(browserProps as Partial<MonitorFields>) ?? true);

      expect(result).not.toEqual(expect.arrayContaining([true]));
    });
  });

  describe('Browser params', () => {
    const validateParams = validate[MonitorTypeEnum.BROWSER][ConfigKey.PARAMS];

    it.each(['[]', '["secret"]', '"secret"', '42', 'null', '{invalid'])(
      'rejects params that are not a JSON object: %s',
      (params) => {
        expect(validateParams?.({ [ConfigKey.PARAMS]: params })).toBe(true);
      }
    );

    it.each(['', '{}', '{"username":"elastic"}', '{"retries":3,"options":{"mode":"fast"}}'])(
      'accepts empty or object params: %s',
      (params) => {
        expect(validateParams?.({ [ConfigKey.PARAMS]: params })).toBe(false);
      }
    );
  });

  describe('processors JSON parsing', () => {
    it.each([undefined, null, '', '   ', '[]', []])('treats %p as empty', (value) => {
      expect(parseProcessorsJSON(value)).toEqual({ kind: 'empty' });
      expect(hasConfiguredProcessors(value)).toBe(false);
    });

    it('parses a valid JSON array of processor objects', () => {
      const value = '[{"add_fields":{"target":"","fields":{"env":"prod"}}}]';
      expect(parseProcessorsJSON(value)).toEqual({
        kind: 'valid',
        value: [{ add_fields: { target: '', fields: { env: 'prod' } } }],
      });
      expect(hasConfiguredProcessors(value)).toBe(true);
    });

    it.each(['{invalid', '[{"add_fields":'])('reports invalid JSON for %s', (value) => {
      expect(parseProcessorsJSON(value)).toEqual({ kind: 'invalid_json' });
      expect(hasConfiguredProcessors(value)).toBe(false);
    });

    it.each(['{}', '{"add_fields":{}}', '["drop_event"]', '[123]', '[null]', '[[]]'])(
      'reports invalid shape for %s',
      (value) => {
        expect(parseProcessorsJSON(value)).toEqual({ kind: 'invalid_shape' });
        expect(hasConfiguredProcessors(value)).toBe(false);
      }
    );
  });

  // TODO: Add test for other monitor types if needed
});
