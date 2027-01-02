/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment-timezone';
import { LoggingConfig, config, loggerContextPluginConfigSchema } from './logging_config';

test('`schema` creates correct schema with defaults.', () => {
  expect(config.schema.validate({})).toMatchInlineSnapshot(`
    Object {
      "appenders": Map {},
      "browser": Object {
        "loggers": Array [],
        "root": Object {
          "level": "info",
        },
      },
      "loggers": Array [],
      "root": Object {
        "appenders": Array [
          "default",
        ],
        "level": "info",
      },
    }
  `);
});

test('`schema` throws if `root` logger does not have appenders configured.', () => {
  expect(() =>
    config.schema.validate({
      root: {
        appenders: [],
      },
    })
  ).toThrowErrorMatchingInlineSnapshot(
    `"[root.appenders]: array size is [0], but cannot be smaller than [1]"`
  );
});

test('`schema` does not throw if `root` logger does not have "default" appender configured.', () => {
  expect(() =>
    config.schema.validate({
      root: {
        appenders: ['console'],
      },
    })
  ).not.toThrow();
});

test('`getParentLoggerContext()` returns correct parent context name.', () => {
  expect(LoggingConfig.getParentLoggerContext('a.b.c')).toEqual('a.b');
  expect(LoggingConfig.getParentLoggerContext('a.b')).toEqual('a');
  expect(LoggingConfig.getParentLoggerContext('a')).toEqual('root');
});

test('`getLoggerContext()` returns correct joined context name.', () => {
  expect(LoggingConfig.getLoggerContext(['a', 'b', 'c'])).toEqual('a.b.c');
  expect(LoggingConfig.getLoggerContext(['a', 'b'])).toEqual('a.b');
  expect(LoggingConfig.getLoggerContext(['a'])).toEqual('a');
  expect(LoggingConfig.getLoggerContext([])).toEqual('root');
});

test('correctly fills in default config.', () => {
  const configValue = new LoggingConfig(config.schema.validate({}));

  expect(configValue.appenders.size).toBe(2);

  expect(configValue.appenders.get('default')).toEqual({
    type: 'console',
    layout: { type: 'pattern', highlight: true },
  });
  expect(configValue.appenders.get('console')).toEqual({
    type: 'console',
    layout: { type: 'pattern', highlight: true },
  });
});

test('correctly fills in custom `appenders` config.', () => {
  const configValue = new LoggingConfig(
    config.schema.validate({
      appenders: {
        console: {
          type: 'console',
          layout: { type: 'pattern' },
        },
      },
    })
  );

  expect(configValue.appenders.size).toBe(2);

  expect(configValue.appenders.get('default')).toEqual({
    type: 'console',
    layout: { type: 'pattern', highlight: true },
  });
  expect(configValue.appenders.get('console')).toEqual({
    type: 'console',
    layout: { type: 'pattern' },
  });
});

test('correctly fills in default `loggers` config.', () => {
  const configValue = new LoggingConfig(config.schema.validate({}));

  expect(configValue.loggers.size).toBe(1);
  expect(configValue.loggers.get('root')).toEqual({
    appenders: ['default'],
    name: 'root',
    level: 'info',
    filters: [],
  });
});

test('correctly fills in custom `loggers` config.', () => {
  const configValue = new LoggingConfig(
    config.schema.validate({
      appenders: {
        file: {
          type: 'file',
          layout: { type: 'pattern' },
          fileName: 'path',
        },
      },
      loggers: [
        {
          appenders: ['file'],
          name: 'plugins',
          level: 'warn',
        },
        {
          name: 'plugins.pid',
          level: 'trace',
        },
        {
          appenders: ['default'],
          name: 'http',
          level: 'error',
        },
      ],
    })
  );

  expect(configValue.loggers.size).toBe(4);
  expect(configValue.loggers.get('root')).toEqual({
    appenders: ['default'],
    name: 'root',
    level: 'info',
    filters: [],
  });
  expect(configValue.loggers.get('plugins')).toEqual({
    appenders: ['file'],
    name: 'plugins',
    level: 'warn',
    filters: [],
  });
  expect(configValue.loggers.get('plugins.pid')).toEqual({
    appenders: ['file'],
    name: 'plugins.pid',
    level: 'trace',
    filters: [],
  });
  expect(configValue.loggers.get('http')).toEqual({
    appenders: ['default'],
    name: 'http',
    level: 'error',
    filters: [],
  });
});

test('correctly fills in custom browser-side `loggers` config.', () => {
  const configValue = config.schema.validate({
    browser: {
      loggers: [
        {
          name: 'plugins',
          level: 'warn',
        },
        {
          name: 'http',
          level: 'error',
        },
      ],
    },
  });

  expect(configValue.browser.loggers).toMatchInlineSnapshot(`
    Array [
      Object {
        "level": "warn",
        "name": "plugins",
      },
      Object {
        "level": "error",
        "name": "http",
      },
    ]
  `);
});

test('fails if loggers use unknown appenders.', () => {
  const validateConfig = config.schema.validate({
    loggers: [
      {
        appenders: ['unknown'],
        name: 'some.nested.context',
      },
    ],
  });

  expect(() => new LoggingConfig(validateConfig)).toThrowErrorMatchingInlineSnapshot(
    `"Logger \\"some.nested.context\\" contains unsupported appender key \\"unknown\\"."`
  );
});

describe('extend', () => {
  it('adds new appenders', () => {
    const configValue = new LoggingConfig(
      config.schema.validate({
        appenders: {
          file1: {
            type: 'file',
            layout: { type: 'pattern' },
            fileName: 'path',
          },
        },
      })
    );

    const mergedConfigValue = configValue.extend(
      config.schema.validate({
        appenders: {
          file2: {
            type: 'file',
            layout: { type: 'pattern' },
            fileName: 'path',
          },
        },
      })
    );

    expect([...mergedConfigValue.appenders.keys()]).toEqual([
      'default',
      'console',
      'file1',
      'file2',
    ]);
  });

  it('overrides appenders', () => {
    const configValue = new LoggingConfig(
      config.schema.validate({
        appenders: {
          file1: {
            type: 'file',
            layout: { type: 'pattern' },
            fileName: 'path',
          },
        },
      })
    );

    const mergedConfigValue = configValue.extend(
      config.schema.validate({
        appenders: {
          file1: {
            type: 'file',
            layout: { type: 'json' },
            fileName: 'updatedPath',
          },
        },
      })
    );

    expect(mergedConfigValue.appenders.get('file1')).toEqual({
      type: 'file',
      layout: { type: 'json' },
      fileName: 'updatedPath',
    });
  });

  it('adds new loggers', () => {
    const configValue = new LoggingConfig(
      config.schema.validate({
        loggers: [
          {
            name: 'plugins',
            level: 'warn',
          },
        ],
      })
    );

    const mergedConfigValue = configValue.extend(
      config.schema.validate({
        loggers: [
          {
            name: 'plugins.pid',
            level: 'trace',
          },
        ],
      })
    );

    expect([...mergedConfigValue.loggers.keys()]).toEqual(['root', 'plugins', 'plugins.pid']);
  });

  it('overrides loggers', () => {
    const configValue = new LoggingConfig(
      config.schema.validate({
        loggers: [
          {
            name: 'plugins',
            level: 'warn',
          },
        ],
      })
    );

    const mergedConfigValue = configValue.extend(
      config.schema.validate({
        loggers: [
          {
            appenders: ['console'],
            name: 'plugins',
            level: 'trace',
          },
        ],
      })
    );

    expect(mergedConfigValue.loggers.get('plugins')).toEqual({
      appenders: ['console'],
      name: 'plugins',
      level: 'trace',
      filters: [],
    });
  });
});

describe('meta filters', () => {
  it('accepts a valid meta filter in logger config', () => {
    const configValue = new LoggingConfig(
      config.schema.validate({
        loggers: [
          {
            name: 'plugins.alerting',
            level: 'warn',
            filters: [{ type: 'meta', match: { 'labels.ruleType': 'esql' }, level: 'debug' }],
          },
        ],
      })
    );

    expect(configValue.loggers.get('plugins.alerting')).toEqual({
      appenders: ['default'],
      name: 'plugins.alerting',
      level: 'warn',
      filters: [{ type: 'meta', match: { 'labels.ruleType': 'esql' }, level: 'debug' }],
    });
  });

  it('accepts filters with numeric and boolean match values', () => {
    expect(() =>
      config.schema.validate({
        loggers: [
          {
            name: 'plugins',
            level: 'warn',
            filters: [{ type: 'meta', match: { retryCount: 3, enabled: true }, level: 'trace' }],
          },
        ],
      })
    ).not.toThrow();
  });

  it('defaults to an empty filters array when none are specified', () => {
    const configValue = new LoggingConfig(
      config.schema.validate({
        loggers: [{ name: 'plugins', level: 'warn' }],
      })
    );

    expect(configValue.loggers.get('plugins')?.filters).toEqual([]);
  });

  it('rejects a filter with an invalid level', () => {
    expect(() =>
      config.schema.validate({
        loggers: [
          {
            name: 'plugins',
            level: 'warn',
            filters: [{ type: 'meta', match: { 'labels.ruleType': 'esql' }, level: 'verbose' }],
          },
        ],
      })
    ).toThrow();
  });

  it('rejects a filter with a missing level', () => {
    expect(() =>
      config.schema.validate({
        loggers: [
          {
            name: 'plugins',
            level: 'warn',
            filters: [{ type: 'meta', match: { 'labels.ruleType': 'esql' } }],
          },
        ],
      })
    ).toThrow();
  });

  it('rejects a filter with an empty match object', () => {
    expect(() =>
      config.schema.validate({
        loggers: [
          {
            name: 'plugins',
            level: 'warn',
            filters: [{ type: 'meta', match: {}, level: 'debug' }],
          },
        ],
      })
    ).toThrow();
  });

  it('rejects more than 10 filters per logger', () => {
    expect(() =>
      config.schema.validate({
        loggers: [
          {
            name: 'plugins',
            level: 'warn',
            filters: Array.from({ length: 11 }, (_, i) => ({
              type: 'meta' as const,
              match: { key: `val${i}` },
              level: 'debug' as const,
            })),
          },
        ],
      })
    ).toThrow();
  });

  it('inherits filters from the parent logger when the child entry omits them', () => {
    const parentFilter = {
      type: 'meta' as const,
      match: { 'labels.ruleType': 'esql' },
      level: 'debug' as const,
    };
    const configValue = new LoggingConfig(
      config.schema.validate({
        loggers: [
          {
            name: 'plugins.alerting',
            level: 'warn',
            filters: [parentFilter],
          },
          {
            name: 'plugins.alerting.rules',
            level: 'info',
          },
        ],
      })
    );

    expect(configValue.loggers.get('plugins.alerting.rules')?.filters).toEqual([parentFilter]);
  });

  it('accepts filters: null to opt out of inherited filters', () => {
    const parentFilter = {
      type: 'meta' as const,
      match: { 'labels.ruleType': 'esql' },
      level: 'debug' as const,
    };
    const configValue = new LoggingConfig(
      config.schema.validate({
        loggers: [
          {
            name: 'plugins.alerting',
            level: 'warn',
            filters: [parentFilter],
          },
          {
            name: 'plugins.alerting.rules',
            level: 'info',
            filters: null,
          },
        ],
      })
    );

    expect(configValue.loggers.get('plugins.alerting.rules')?.filters).toEqual([]);
  });

  it('skips a parent with filters: null when inheriting from a higher ancestor', () => {
    const grandparentFilter = {
      type: 'meta' as const,
      match: { 'labels.ruleType': 'esql' },
      level: 'debug' as const,
    };
    const configValue = new LoggingConfig(
      config.schema.validate({
        loggers: [
          {
            name: 'plugins',
            level: 'warn',
            filters: [grandparentFilter],
          },
          {
            name: 'plugins.alerting',
            level: 'info',
            filters: null,
          },
          {
            name: 'plugins.alerting.rules',
            level: 'info',
          },
        ],
      })
    );

    expect(configValue.loggers.get('plugins.alerting')?.filters).toEqual([]);
    expect(configValue.loggers.get('plugins.alerting.rules')?.filters).toEqual([grandparentFilter]);
  });

  it('rejects more than 10 keys in a filter match object', () => {
    expect(() =>
      config.schema.validate({
        loggers: [
          {
            name: 'plugins',
            level: 'warn',
            filters: [
              {
                type: 'meta',
                match: Object.fromEntries(
                  Array.from({ length: 11 }, (_, i) => [`key${i}`, `value${i}`])
                ),
                level: 'debug',
              },
            ],
          },
        ],
      })
    ).toThrow();
  });

  it('rejects match keys and string values that exceed max length', () => {
    expect(() =>
      config.schema.validate({
        loggers: [
          {
            name: 'plugins',
            level: 'warn',
            filters: [
              {
                type: 'meta',
                match: { [`${'a'.repeat(257)}`]: 'value' },
                level: 'debug',
              },
            ],
          },
        ],
      })
    ).toThrow();

    expect(() =>
      config.schema.validate({
        loggers: [
          {
            name: 'plugins',
            level: 'warn',
            filters: [
              {
                type: 'meta',
                match: { key: 'a'.repeat(1025) },
                level: 'debug',
              },
            ],
          },
        ],
      })
    ).toThrow();
  });
});

describe('rateLimit config', () => {
  it('validates rateLimit on root and loggers with defaults', () => {
    const validated = config.schema.validate({
      root: {
        rateLimit: { maxRecords: 120 },
      },
      loggers: [
        {
          name: 'plugins.security.audit',
          rateLimit: { enabled: false },
        },
        {
          name: 'plugins.alerting',
          rateLimit: { maxRecords: 60, window: '30s' },
        },
      ],
    });

    expect(validated.root.rateLimit?.enabled).toBe(true);
    expect(validated.root.rateLimit?.maxRecords).toBe(120);
    expect(validated.root.rateLimit?.window.asMilliseconds()).toBe(60_000);
    expect(validated.loggers[0].rateLimit?.enabled).toBe(false);
    expect(validated.loggers[1].rateLimit?.window.asMilliseconds()).toBe(30_000);
  });

  it('allows enabled: false alongside maxRecords and window for override kill-switches', () => {
    const validated = config.schema.validate({
      root: {
        rateLimit: { enabled: false, maxRecords: 120, window: '1m' },
      },
    });
    expect(validated.root.rateLimit?.enabled).toBe(false);
    expect(validated.root.rateLimit?.maxRecords).toBe(120);
  });

  it('rejects enabled: true without maxRecords, non-integer/invalid maxRecords, or invalid/short window', () => {
    expect(() => config.schema.validate({ root: { rateLimit: {} } })).toThrow(
      /maxRecords is required when rateLimit\.enabled is true/
    );
    expect(() => config.schema.validate({ root: { rateLimit: { maxRecords: 0 } } })).toThrow();
    expect(() => config.schema.validate({ root: { rateLimit: { maxRecords: 1.5 } } })).toThrow(
      /must be an integer/
    );
    expect(() =>
      config.schema.validate({ root: { rateLimit: { maxRecords: 10, window: '500ms' } } })
    ).toThrow();
    expect(() =>
      config.schema.validate({
        root: { rateLimit: { maxRecords: 10, window: moment.duration(NaN) } },
      })
    ).toThrow(/must be a valid duration/);
  });

  it('inherits rateLimit down the hierarchy, respects enabled: false opt-out, and allows re-enabling below it', () => {
    const loggingConfig = new LoggingConfig(
      config.schema.validate({
        root: {
          rateLimit: { maxRecords: 120, window: '1m' },
        },
        loggers: [
          { name: 'plugins' },
          { name: 'plugins.security.audit', rateLimit: { enabled: false } },
          { name: 'plugins.security.audit.ecs' },
          {
            name: 'plugins.security.audit.noisy',
            rateLimit: { maxRecords: 10, window: '1m' },
          },
          { name: 'plugins.alerting', rateLimit: { maxRecords: 30, window: '1m' } },
          { name: 'plugins.alerting.esql' },
        ],
      })
    );

    expect(loggingConfig.loggers.get('plugins')?.rateLimit?.maxRecords).toBe(120);
    expect(loggingConfig.loggers.get('plugins.security.audit')?.rateLimit?.enabled).toBe(false);
    expect(loggingConfig.loggers.get('plugins.security.audit.ecs')?.rateLimit?.enabled).toBe(false);
    expect(loggingConfig.loggers.get('plugins.security.audit.noisy')?.rateLimit?.enabled).toBe(
      true
    );
    expect(loggingConfig.loggers.get('plugins.security.audit.noisy')?.rateLimit?.maxRecords).toBe(
      10
    );
    expect(loggingConfig.loggers.get('plugins.alerting')?.rateLimit?.maxRecords).toBe(30);
    expect(loggingConfig.loggers.get('plugins.alerting.esql')?.rateLimit?.maxRecords).toBe(30);
  });

  it('extend() preserves existing rateLimit when contextConfig omits it, and overrides when explicit', () => {
    const base = new LoggingConfig(
      config.schema.validate({
        root: { rateLimit: { maxRecords: 120, window: '1m' } },
        loggers: [
          { name: 'plugins.security.audit.ecs', rateLimit: { enabled: false } },
          { name: 'plugins.alerting', rateLimit: { maxRecords: 60, window: '1m' } },
        ],
      })
    );

    const extended = base.extend(
      loggerContextPluginConfigSchema.validate({
        loggers: [
          { name: 'plugins.security.audit.ecs', level: 'info', appenders: ['default'] },
          {
            name: 'plugins.alerting',
            level: 'warn',
            appenders: ['default'],
            rateLimit: { maxRecords: 15, window: '30s' },
          },
        ],
      })
    );

    expect(extended.loggers.get('plugins.security.audit.ecs')?.rateLimit?.enabled).toBe(false);
    expect(extended.loggers.get('plugins.alerting')?.rateLimit?.maxRecords).toBe(15);
    expect(extended.loggers.get('plugins.alerting')?.rateLimit?.window?.asMilliseconds()).toBe(
      30_000
    );
  });
});
