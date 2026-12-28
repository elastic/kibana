/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EcsVersion } from '@elastic/ecs';
import { fc } from '@fast-check/jest';
import type { LogRecord } from '@kbn/logging';
import { LogLevel } from '@kbn/logging';
import { JsonLayout } from './json_layout';
import { createFixedOffsetDate } from '../test_helpers/fixed_offset_date';

jest.spyOn(process, 'uptime').mockReturnValue(10);

const EST_OFFSET_MINUTES = 300;
const timestamp = createFixedOffsetDate(Date.UTC(2012, 1, 1, 14, 30, 22, 11), EST_OFFSET_MINUTES);
const records: LogRecord[] = [
  {
    context: 'context-1',
    error: {
      message: 'Some error message',
      name: 'Some error name',
      stack: 'Some error stack',
    },
    level: LogLevel.Fatal,
    message: 'message-1',
    timestamp,
    pid: 5355,
  },
  {
    context: 'context-2',
    level: LogLevel.Error,
    message: 'message-2',
    timestamp,
    pid: 5355,
  },
  {
    context: 'context-3',
    level: LogLevel.Warn,
    message: 'message-3',
    timestamp,
    pid: 5355,
  },
  {
    context: 'context-4',
    level: LogLevel.Debug,
    message: 'message-4',
    timestamp,
    pid: 5355,
  },
  {
    context: 'context-5',
    level: LogLevel.Info,
    message: 'message-5',
    timestamp,
    pid: 5355,
  },
  {
    context: 'context-6',
    level: LogLevel.Trace,
    message: 'message-6',
    timestamp,
    pid: 5355,
  },
  {
    context: 'context-7',
    level: LogLevel.Trace,
    message: 'message-6',
    timestamp,
    pid: 5355,
    spanId: 'spanId-1',
    traceId: 'traceId-1',
    transactionId: 'transactionId-1',
  },
];

test('`createConfigSchema()` creates correct schema.', () => {
  const layoutSchema = JsonLayout.configSchema;

  expect(layoutSchema.validate({ type: 'json' })).toEqual({ type: 'json' });
});

test('`format()` correctly formats record and includes correct ECS version.', () => {
  const layout = new JsonLayout();

  for (const record of records) {
    const { ecs, ...restOfRecord } = JSON.parse(layout.format(record));
    expect(ecs).toStrictEqual({ version: EcsVersion });
    expect(restOfRecord).toMatchSnapshot();
  }
});

test('`format()` correctly formats record with meta-data', () => {
  const layout = new JsonLayout();

  expect(
    JSON.parse(
      layout.format({
        context: 'context-with-meta',
        level: LogLevel.Debug,
        message: 'message-with-meta',
        timestamp,
        pid: 5355,
        meta: {
          // @ts-expect-error ECS custom meta
          version: {
            from: 'v7',
            to: 'v8',
          },
        },
      })
    )
  ).toStrictEqual({
    ecs: { version: expect.any(String) },
    '@timestamp': '2012-02-01T09:30:22.011-05:00',
    log: {
      level: 'DEBUG',
      logger: 'context-with-meta',
    },
    message: 'message-with-meta',
    version: {
      from: 'v7',
      to: 'v8',
    },
    process: {
      pid: 5355,
      uptime: 10,
    },
  });
});

test('`format()` correctly formats error record with meta-data', () => {
  const layout = new JsonLayout();

  expect(
    JSON.parse(
      layout.format({
        level: LogLevel.Debug,
        context: 'error-with-meta',
        error: {
          message: 'Some error message',
          name: 'Some error type',
          stack: 'Some error stack',
        },
        message: 'Some error message',
        timestamp,
        pid: 5355,
        meta: {
          // @ts-expect-error ECS custom meta
          version: {
            from: 'v7',
            to: 'v8',
          },
        },
      })
    )
  ).toStrictEqual({
    ecs: { version: expect.any(String) },
    '@timestamp': '2012-02-01T09:30:22.011-05:00',
    log: {
      level: 'DEBUG',
      logger: 'error-with-meta',
    },
    error: {
      message: 'Some error message',
      type: 'Some error type',
      stack_trace: 'Some error stack',
    },
    message: 'Some error message',
    version: {
      from: 'v7',
      to: 'v8',
    },
    process: {
      pid: 5355,
      uptime: 10,
    },
  });
});

test('format() meta can merge override logs', () => {
  const layout = new JsonLayout();
  expect(
    JSON.parse(
      layout.format({
        timestamp,
        message: 'foo',
        level: LogLevel.Error,
        context: 'bar',
        pid: 3,
        meta: {
          log: {
            // @ts-expect-error ECS custom meta
            kbn_custom_field: 'hello',
          },
        },
      })
    )
  ).toStrictEqual({
    ecs: { version: expect.any(String) },
    '@timestamp': '2012-02-01T09:30:22.011-05:00',
    message: 'foo',
    log: {
      level: 'ERROR',
      logger: 'bar',
      kbn_custom_field: 'hello',
    },
    process: {
      pid: 3,
      uptime: 10,
    },
  });
});

test('format() meta can not override message', () => {
  const layout = new JsonLayout();
  expect(
    JSON.parse(
      layout.format({
        message: 'foo',
        timestamp,
        level: LogLevel.Debug,
        context: 'bar',
        pid: 3,
        meta: {
          // @ts-expect-error cannot override message
          message: 'baz',
        },
      })
    )
  ).toStrictEqual({
    ecs: { version: expect.any(String) },
    '@timestamp': '2012-02-01T09:30:22.011-05:00',
    message: 'foo',
    log: {
      level: 'DEBUG',
      logger: 'bar',
    },
    process: {
      pid: 3,
      uptime: 10,
    },
  });
});

test('format() meta can not override ecs version', () => {
  const layout = new JsonLayout();
  expect(
    JSON.parse(
      layout.format({
        message: 'foo',
        timestamp,
        level: LogLevel.Debug,
        context: 'bar',
        pid: 3,
        meta: {
          // @ts-expect-error cannot override ecs version
          ecs: 1,
        },
      })
    )
  ).toStrictEqual({
    ecs: { version: expect.any(String) },
    '@timestamp': '2012-02-01T09:30:22.011-05:00',
    message: 'foo',
    log: {
      level: 'DEBUG',
      logger: 'bar',
    },
    process: {
      pid: 3,
      uptime: 10,
    },
  });
});

test('format() meta can not override logger or level', () => {
  const layout = new JsonLayout();
  expect(
    JSON.parse(
      layout.format({
        message: 'foo',
        timestamp,
        level: LogLevel.Debug,
        context: 'bar',
        pid: 3,
        meta: {
          log: {
            // @ts-expect-error cannot override log.level
            level: 'IGNORE',
            logger: 'me',
          },
        },
      })
    )
  ).toStrictEqual({
    ecs: { version: expect.any(String) },
    '@timestamp': '2012-02-01T09:30:22.011-05:00',
    message: 'foo',
    log: {
      level: 'DEBUG',
      logger: 'bar',
    },
    process: {
      pid: 3,
      uptime: 10,
    },
  });
});

test('format() meta can not override timestamp', () => {
  const layout = new JsonLayout();
  expect(
    JSON.parse(
      layout.format({
        message: 'foo',
        timestamp,
        level: LogLevel.Debug,
        context: 'bar',
        pid: 3,
        meta: {
          // @ts-expect-error cannot override @timestamp
          '@timestamp': '2099-02-01T09:30:22.011-05:00',
        },
      })
    )
  ).toStrictEqual({
    ecs: { version: expect.any(String) },
    '@timestamp': '2012-02-01T09:30:22.011-05:00',
    message: 'foo',
    log: {
      level: 'DEBUG',
      logger: 'bar',
    },
    process: {
      pid: 3,
      uptime: 10,
    },
  });
});

test('format() meta can not override tracing properties', () => {
  const layout = new JsonLayout();
  expect(
    JSON.parse(
      layout.format({
        message: 'foo',
        timestamp,
        level: LogLevel.Debug,
        context: 'bar',
        pid: 3,
        meta: {
          span: { id: 'span_override' },
          trace: { id: 'trace_override' },
          transaction: { id: 'transaction_override' },
        },
        spanId: 'spanId',
        traceId: 'traceId',
        transactionId: 'transactionId',
      })
    )
  ).toStrictEqual({
    ecs: { version: expect.any(String) },
    '@timestamp': '2012-02-01T09:30:22.011-05:00',
    message: 'foo',
    log: {
      level: 'DEBUG',
      logger: 'bar',
    },
    process: {
      pid: 3,
      uptime: 10,
    },
    span: { id: 'span_override' },
    trace: { id: 'trace_override' },
    transaction: { id: 'transaction_override' },
  });
});

test('format() meta.toJSON() is used if own property', () => {
  const layout = new JsonLayout();
  expect(
    JSON.parse(
      layout.format({
        message: 'foo',
        timestamp,
        level: LogLevel.Debug,
        context: 'bar',
        pid: 3,
        meta: {
          server: {
            address: 'localhost',
          },
          service: {
            version: '1',
          },
          // @ts-expect-error cannot override @timestamp
          toJSON() {
            return {
              server: {
                address: 'localhost',
              },
            };
          },
        },
      })
    )
  ).toStrictEqual({
    ecs: { version: expect.any(String) },
    '@timestamp': '2012-02-01T09:30:22.011-05:00',
    message: 'foo',
    log: {
      level: 'DEBUG',
      logger: 'bar',
    },
    process: {
      pid: 3,
      uptime: 10,
    },
    server: {
      address: 'localhost',
    },
  });
});

test('format() meta.toJSON() is used if present on prototype', () => {
  class SomeClass {
    foo: string = 'bar';
    hello: string = 'dolly';

    toJSON() {
      return {
        foo: this.foo,
      };
    }
  }

  const someInstance = new SomeClass();

  const layout = new JsonLayout();
  expect(
    JSON.parse(
      layout.format({
        message: 'foo',
        timestamp,
        level: LogLevel.Debug,
        context: 'bar',
        pid: 3,
        // @ts-expect-error meta is not of the correct type
        meta: someInstance,
      })
    )
  ).toStrictEqual({
    ecs: { version: expect.any(String) },
    '@timestamp': '2012-02-01T09:30:22.011-05:00',
    message: 'foo',
    log: {
      level: 'DEBUG',
      logger: 'bar',
    },
    process: {
      pid: 3,
      uptime: 10,
    },
    foo: 'bar',
  });
});

test('format() correctly serializes meta.error if it is an Error object', () => {
  const layout = new JsonLayout();
  const metaError = new Error('Meta error message');
  metaError.name = 'MetaErrorType';
  metaError.stack = 'MetaErrorStack';

  expect(
    JSON.parse(
      layout.format({
        level: LogLevel.Debug,
        context: 'context-meta-error',
        message: 'message-meta-error',
        timestamp,
        pid: 5355,
        meta: {
          server: {
            address: 'localhost',
          },
          error: metaError, // This is the Error object within meta
        },
      })
    )
  ).toStrictEqual({
    ecs: { version: expect.any(String) },
    '@timestamp': '2012-02-01T09:30:22.011-05:00',
    log: {
      level: 'DEBUG',
      logger: 'context-meta-error',
    },
    message: 'message-meta-error',
    server: {
      address: 'localhost',
    },
    error: {
      message: metaError.message,
      type: metaError.name,
      stack_trace: metaError.stack,
    },
    process: {
      pid: 5355,
      uptime: 10,
    },
  });
});

test('format() correctly serializes meta.error after calling meta.toJSON() if meta.error is an Error object', () => {
  const layout = new JsonLayout();
  const metaError = new Error('Special meta error');
  metaError.name = 'SpecialErrorType';
  metaError.stack = 'SpecialErrorStack';

  const customMeta = {
    someProp: 'initialValue',
    error: metaError,
    toJSON() {
      return { customData: 'toJSON-executed', someProp: this.someProp, error: this.error };
    },
  };

  expect(
    JSON.parse(
      layout.format({
        level: LogLevel.Debug,
        context: 'context-meta-error-with-toJSON',
        message: 'message-meta-error-with-toJSON',
        timestamp,
        pid: 5355,
        meta: customMeta,
      })
    )
  ).toStrictEqual({
    ecs: { version: expect.any(String) },
    '@timestamp': '2012-02-01T09:30:22.011-05:00',
    customData: 'toJSON-executed',
    log: {
      level: 'DEBUG',
      logger: 'context-meta-error-with-toJSON',
    },
    message: 'message-meta-error-with-toJSON',
    someProp: 'initialValue',
    error: {
      message: metaError.message,
      type: metaError.name,
      stack_trace: metaError.stack,
    },
    process: {
      pid: 5355,
      uptime: 10,
    },
  });
});

const nonObjectMetaArb = fc.oneof(
  fc.string(),
  fc.boolean(),
  fc.integer(),
  fc.float({ noNaN: false, noDefaultInfinity: true }),
  fc.array(fc.string(), { maxLength: 20 })
);

test('format() serializes non-object meta as plain string in error', () => {
  fc.assert(
    fc.property(nonObjectMetaArb, (meta) => {
      const layout = new JsonLayout();

      expect(
        JSON.parse(
          layout.format({
            message: 'foo',
            timestamp,
            level: LogLevel.Debug,
            context: 'bar',
            pid: 3,
            // @ts-expect-error validating defensive runtime behavior
            meta,
          })
        )
      ).toStrictEqual({
        ecs: { version: expect.any(String) },
        '@timestamp': '2012-02-01T09:30:22.011-05:00',
        message: 'foo',
        log: {
          level: 'DEBUG',
          logger: 'bar',
        },
        error: String(meta),
        process: {
          pid: 3,
          uptime: 10,
        },
      });
    }),
    { seed: jest.getSeed() }
  );
});

test('format() does not add error when meta is null', () => {
  const layout = new JsonLayout();

  expect(
    JSON.parse(
      layout.format({
        message: 'foo',
        timestamp,
        level: LogLevel.Debug,
        context: 'bar',
        pid: 3,
        // @ts-expect-error validating defensive runtime behavior
        meta: null,
      })
    )
  ).toStrictEqual({
    ecs: { version: expect.any(String) },
    '@timestamp': '2012-02-01T09:30:22.011-05:00',
    message: 'foo',
    log: {
      level: 'DEBUG',
      logger: 'bar',
    },
    process: {
      pid: 3,
      uptime: 10,
    },
  });
});

const nonObjectToJsonReturnArb = fc.oneof(
  fc.string(),
  fc.boolean(),
  fc.integer(),
  fc.constant(null),
  fc.constant(undefined),
  fc.array(fc.string(), { maxLength: 20 })
);

test('format() serializes non-object meta.toJSON() output as string in error', () => {
  fc.assert(
    fc.property(nonObjectToJsonReturnArb, (toJsonValue) => {
      const layout = new JsonLayout();

      expect(
        JSON.parse(
          layout.format({
            message: 'foo',
            timestamp,
            level: LogLevel.Debug,
            context: 'bar',
            pid: 3,
            meta: {
              // @ts-expect-error validating defensive runtime behavior
              toJSON() {
                return toJsonValue;
              },
            },
          })
        )
      ).toStrictEqual({
        ecs: { version: expect.any(String) },
        '@timestamp': '2012-02-01T09:30:22.011-05:00',
        message: 'foo',
        log: {
          level: 'DEBUG',
          logger: 'bar',
        },
        error: { message: String(toJsonValue) },
        process: {
          pid: 3,
          uptime: 10,
        },
      });
    }),
    { seed: jest.getSeed() }
  );
});

test('format() serializes Error from meta.toJSON()', () => {
  const layout = new JsonLayout();
  const metaError = new Error('boom');
  metaError.name = 'BoomError';
  metaError.stack = 'BoomStack';

  expect(
    JSON.parse(
      layout.format({
        message: 'foo',
        timestamp,
        level: LogLevel.Debug,
        context: 'bar',
        pid: 3,
        meta: {
          // @ts-expect-error validating defensive runtime behavior
          toJSON() {
            return { error: metaError };
          },
        },
      })
    )
  ).toStrictEqual({
    ecs: { version: expect.any(String) },
    '@timestamp': '2012-02-01T09:30:22.011-05:00',
    message: 'foo',
    log: {
      level: 'DEBUG',
      logger: 'bar',
    },
    error: {
      message: metaError.message,
      type: metaError.name,
      stack_trace: metaError.stack,
    },
    process: {
      pid: 3,
      uptime: 10,
    },
  });
});
