/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment';
import { config } from './config';

const CONFIDENCE_ENCRYPTION_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('cloudExperiments config', () => {
  describe.each([true, false])('when disabled (dev: %p)', (dev) => {
    const ctx = { dev };
    test('should default to `enabled:false` and the rest empty', () => {
      expect(config.schema.validate({}, ctx)).toStrictEqual({
        enabled: false,
        metadata_refresh_interval: moment.duration(1, 'h'),
      });
    });

    test('it should allow any additional config', () => {
      const cfg = {
        enabled: false,
        launch_darkly: {
          sdk_key: 'sdk-1234',
          client_id: '1234',
          client_log_level: 'none',
        },
      };
      expect(config.schema.validate(cfg, ctx)).toStrictEqual({
        ...cfg,
        // Additional default fields
        metadata_refresh_interval: moment.duration(1, 'h'),
      });
    });

    test('it should allow any additional config (missing launch_darkly)', () => {
      const cfg = {
        enabled: false,
        metadata_refresh_interval: '1s',
      };
      expect(config.schema.validate(cfg, ctx)).toStrictEqual({
        ...cfg,
        metadata_refresh_interval: moment.duration(1, 's'),
      });
    });
  });

  describe('when enabled', () => {
    describe('in dev mode', () => {
      const ctx = { dev: true };
      test('in dev mode, it allows `launch_darkly` to be empty', () => {
        expect(config.schema.validate({ enabled: true }, ctx)).toStrictEqual({
          enabled: true,
          metadata_refresh_interval: moment.duration(1, 'h'),
        });
      });

      test('in dev mode, it allows `launch_darkly` and `flag_overrides` to be empty', () => {
        expect(config.schema.validate({ enabled: true }, ctx)).toStrictEqual({
          enabled: true,
          metadata_refresh_interval: moment.duration(1, 'h'),
        });
      });
    });

    describe('in prod (non-dev mode)', () => {
      const ctx = { dev: false };
      test('client_id is optional because the browser does not use it', () => {
        expect(
          config.schema.validate(
            {
              enabled: true,
              launch_darkly: { sdk_key: 'sdk-1234' },
            },
            ctx
          )
        ).toEqual({
          enabled: true,
          launch_darkly: {
            sdk_key: 'sdk-1234',
            client_log_level: 'none',
          },
          metadata_refresh_interval: moment.duration(1, 'h'),
        });
      });

      test('it does not enforce any provider config (the plugin validates it on start up)', () => {
        expect(config.schema.validate({ enabled: true }, ctx)).toStrictEqual({
          enabled: true,
          metadata_refresh_interval: moment.duration(1, 'h'),
        });
      });
    });
  });

  describe('config_cat', () => {
    test('applies the default poll_interval', () => {
      expect(config.schema.validate({ config_cat: { sdk_key: 'sdk-1234' } })).toStrictEqual({
        enabled: false,
        config_cat: { sdk_key: 'sdk-1234', poll_interval: moment.duration(5, 'm') },
        metadata_refresh_interval: moment.duration(1, 'h'),
      });
    });

    test('requires sdk_key', () => {
      expect(() => config.schema.validate({ config_cat: {} })).toThrowErrorMatchingInlineSnapshot(
        `"[config_cat.sdk_key]: expected value of type [string] but got [undefined]"`
      );
    });

    test('rejects a poll_interval shorter than 10s', () => {
      expect(() =>
        config.schema.validate({ config_cat: { sdk_key: 'sdk-1234', poll_interval: '9s' } })
      ).toThrowErrorMatchingInlineSnapshot(
        `"[config_cat.poll_interval]: Value must be equal to or greater than [PT10S]"`
      );
    });
  });

  describe('confidence', () => {
    test('applies the default poll_interval', () => {
      expect(
        config.schema.validate({
          confidence: { sdk_key: 'sdk-1234', encryption_key: CONFIDENCE_ENCRYPTION_KEY },
        })
      ).toStrictEqual({
        enabled: false,
        confidence: {
          sdk_key: 'sdk-1234',
          encryption_key: CONFIDENCE_ENCRYPTION_KEY,
          poll_interval: moment.duration(10, 's'),
        },
        metadata_refresh_interval: moment.duration(1, 'h'),
      });
    });

    test('requires encryption_key', () => {
      expect(() =>
        config.schema.validate({ confidence: { sdk_key: 'sdk-1234' } })
      ).toThrowErrorMatchingInlineSnapshot(
        `"[confidence.encryption_key]: expected value of type [string] but got [undefined]"`
      );
    });

    test('rejects a poll_interval shorter than 10s', () => {
      expect(() =>
        config.schema.validate({
          confidence: {
            sdk_key: 'sdk-1234',
            encryption_key: CONFIDENCE_ENCRYPTION_KEY,
            poll_interval: '9s',
          },
        })
      ).toThrowErrorMatchingInlineSnapshot(
        `"[confidence.poll_interval]: Value must be equal to or greater than [PT10S]"`
      );
    });

    test.each(['key', 'g'.repeat(64), 'a'.repeat(63)])(
      'rejects the encryption_key %s',
      (encryptionKey) => {
        expect(() =>
          config.schema.validate({
            confidence: { sdk_key: 'sdk-1234', encryption_key: encryptionKey },
          })
        ).toThrow('[confidence.encryption_key]: must contain exactly 64 hexadecimal characters');
      }
    );
  });
});
