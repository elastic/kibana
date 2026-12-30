/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Appender, LogMeta, LogRecord, MetaFilterConfig } from '@kbn/logging';
import { LogLevel } from '@kbn/logging';
import { getLoggerContext } from '..';
import type { CreateLogRecordFn } from './logger';
import { AbstractLogger } from './logger';

describe('AbstractLogger', () => {
  const context = getLoggerContext(['context', 'parent', 'child']);
  const factory = {
    get: jest.fn().mockImplementation(() => logger),
  };

  let appenderMocks: Appender[];

  const createLogRecordSpy: jest.MockedFunction<CreateLogRecordFn> = jest.fn();

  class TestLogger extends AbstractLogger {
    createLogRecord<Meta extends LogMeta>(
      level: LogLevel,
      errorOrMessage: string | Error,
      meta?: Meta
    ) {
      return createLogRecordSpy(level, errorOrMessage, meta);
    }
  }

  let logger: TestLogger;

  beforeEach(() => {
    appenderMocks = [{ append: jest.fn() }, { append: jest.fn() }];
    logger = new TestLogger(context, LogLevel.All, appenderMocks, factory, []);

    createLogRecordSpy.mockImplementation((level, message, meta) => {
      return {
        level,
        message,
        meta,
      } as LogRecord;
    });
  });

  afterEach(() => {
    createLogRecordSpy.mockReset();
  });

  describe('#trace', () => {
    it('calls `createLogRecord` with the correct parameters', () => {
      const meta = { tags: ['foo', 'bar'] };
      logger.trace('some message', meta);

      expect(createLogRecordSpy).toHaveBeenCalledTimes(1);
      expect(createLogRecordSpy).toHaveBeenCalledWith(LogLevel.Trace, 'some message', meta);
    });

    it('pass the log record down to all appenders', () => {
      const logRecord = { message: 'dummy', level: LogLevel.Trace } as LogRecord;
      createLogRecordSpy.mockReturnValue(logRecord);
      logger.trace('some message');
      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).toHaveBeenCalledTimes(1);
        expect(appenderMock.append).toHaveBeenCalledWith(logRecord);
      }
    });
  });

  describe('#debug', () => {
    it('calls `createLogRecord` with the correct parameters', () => {
      const meta = { tags: ['foo', 'bar'] };
      logger.debug('some message', meta);

      expect(createLogRecordSpy).toHaveBeenCalledTimes(1);
      expect(createLogRecordSpy).toHaveBeenCalledWith(LogLevel.Debug, 'some message', meta);
    });

    it('pass the log record down to all appenders', () => {
      const logRecord = { message: 'dummy', level: LogLevel.Debug } as LogRecord;
      createLogRecordSpy.mockReturnValue(logRecord);
      logger.debug('some message');
      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).toHaveBeenCalledTimes(1);
        expect(appenderMock.append).toHaveBeenCalledWith(logRecord);
      }
    });
  });

  describe('#info', () => {
    it('calls `createLogRecord` with the correct parameters', () => {
      const meta = { tags: ['foo', 'bar'] };
      logger.info('some message', meta);

      expect(createLogRecordSpy).toHaveBeenCalledTimes(1);
      expect(createLogRecordSpy).toHaveBeenCalledWith(LogLevel.Info, 'some message', meta);
    });

    it('pass the log record down to all appenders', () => {
      const logRecord = { message: 'dummy', level: LogLevel.Info } as LogRecord;
      createLogRecordSpy.mockReturnValue(logRecord);
      logger.info('some message');
      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).toHaveBeenCalledTimes(1);
        expect(appenderMock.append).toHaveBeenCalledWith(logRecord);
      }
    });
  });

  describe('#warn', () => {
    it('calls `createLogRecord` with the correct parameters', () => {
      const meta = { tags: ['foo', 'bar'] };
      logger.warn('some message', meta);

      expect(createLogRecordSpy).toHaveBeenCalledTimes(1);
      expect(createLogRecordSpy).toHaveBeenCalledWith(LogLevel.Warn, 'some message', meta);
    });

    it('pass the log record down to all appenders', () => {
      const logRecord = { message: 'dummy', level: LogLevel.Warn } as LogRecord;
      createLogRecordSpy.mockReturnValue(logRecord);
      logger.warn('some message');
      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).toHaveBeenCalledTimes(1);
        expect(appenderMock.append).toHaveBeenCalledWith(logRecord);
      }
    });
  });

  describe('#error', () => {
    it('calls `createLogRecord` with the correct parameters', () => {
      const meta = { tags: ['foo', 'bar'] };
      logger.error('some message', meta);

      expect(createLogRecordSpy).toHaveBeenCalledTimes(1);
      expect(createLogRecordSpy).toHaveBeenCalledWith(LogLevel.Error, 'some message', meta);
    });

    it('pass the log record down to all appenders', () => {
      const logRecord = { message: 'dummy', level: LogLevel.Error } as LogRecord;
      createLogRecordSpy.mockReturnValue(logRecord);
      logger.error('some message');
      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).toHaveBeenCalledTimes(1);
        expect(appenderMock.append).toHaveBeenCalledWith(logRecord);
      }
    });
  });

  describe('#fatal', () => {
    it('calls `createLogRecord` with the correct parameters', () => {
      const meta = { tags: ['foo', 'bar'] };
      logger.fatal('some message', meta);

      expect(createLogRecordSpy).toHaveBeenCalledTimes(1);
      expect(createLogRecordSpy).toHaveBeenCalledWith(LogLevel.Fatal, 'some message', meta);
    });

    it('pass the log record down to all appenders', () => {
      const logRecord = { message: 'dummy', level: LogLevel.Fatal } as LogRecord;
      createLogRecordSpy.mockReturnValue(logRecord);
      logger.fatal('some message');
      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).toHaveBeenCalledTimes(1);
        expect(appenderMock.append).toHaveBeenCalledWith(logRecord);
      }
    });
  });

  describe('#get', () => {
    it('calls the logger factory with proper context and return the result', () => {
      logger.get('sub', 'context');
      expect(factory.get).toHaveBeenCalledTimes(1);
      expect(factory.get).toHaveBeenCalledWith(context, 'sub', 'context');

      factory.get.mockClear();
      factory.get.mockImplementation(() => 'some-logger');

      const childLogger = logger.get('other', 'sub');
      expect(factory.get).toHaveBeenCalledTimes(1);
      expect(factory.get).toHaveBeenCalledWith(context, 'other', 'sub');
      expect(childLogger).toEqual('some-logger');
    });
  });

  describe('log level', () => {
    it('does not call appender for records with unsupported levels', () => {
      logger = new TestLogger(context, LogLevel.Warn, appenderMocks, factory);

      logger.trace('some trace message');
      logger.debug('some debug message');
      logger.info('some info message');
      logger.warn('some warn message');
      logger.error('some error message');
      logger.fatal('some fatal message');

      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).toHaveBeenCalledTimes(3);
        expect(appenderMock.append).toHaveBeenCalledWith(
          expect.objectContaining({
            level: LogLevel.Warn,
          })
        );
        expect(appenderMock.append).toHaveBeenCalledWith(
          expect.objectContaining({
            level: LogLevel.Error,
          })
        );
        expect(appenderMock.append).toHaveBeenCalledWith(
          expect.objectContaining({
            level: LogLevel.Fatal,
          })
        );
      }
    });

    it('does not call appender for records with unsupported levels for closure syntax', () => {
      logger = new TestLogger(context, LogLevel.Warn, appenderMocks, factory);

      logger.trace(() => 'some trace message');
      logger.debug(() => 'some debug message');
      logger.info(() => 'some info message');
      logger.warn(() => 'some warn message');
      logger.error(() => 'some error message');
      logger.fatal(() => 'some fatal message');

      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).toHaveBeenCalledTimes(3);
        expect(appenderMock.append).toHaveBeenCalledWith(
          expect.objectContaining({
            level: LogLevel.Warn,
          })
        );
        expect(appenderMock.append).toHaveBeenCalledWith(
          expect.objectContaining({
            level: LogLevel.Error,
          })
        );
        expect(appenderMock.append).toHaveBeenCalledWith(
          expect.objectContaining({
            level: LogLevel.Fatal,
          })
        );
      }
    });
  });

  const orderedLogLevels = [
    LogLevel.Fatal,
    LogLevel.Error,
    LogLevel.Warn,
    LogLevel.Info,
    LogLevel.Debug,
    LogLevel.Trace,
    LogLevel.All,
  ];

  describe('isLevelEnabled', () => {
    for (const logLevel of orderedLogLevels) {
      it(`returns the correct value for a '${logLevel.id}' level logger`, () => {
        const levelLogger = new TestLogger(context, logLevel, appenderMocks, factory);
        for (const level of orderedLogLevels) {
          const levelEnabled = logLevel.supports(level);
          expect(levelLogger.isLevelEnabled(level.id)).toEqual(levelEnabled);
        }
      });
    }
  });

  describe('closure syntax', () => {
    for (const logLevel of orderedLogLevels) {
      it(`evaluates the log function for '${logLevel.id}' level if enabled`, () => {
        logger = new TestLogger(context, LogLevel.All, appenderMocks, factory);
        const logFn = jest.fn(() => 'some message');
        logger.trace(logFn);
        expect(logFn).toHaveBeenCalledTimes(1);
      });

      it(`does not evaluate the log function for '${logLevel.id}' level if not enabled`, () => {
        logger = new TestLogger(context, LogLevel.Off, appenderMocks, factory);
        const logFn = jest.fn(() => 'some message');
        logger.trace(logFn);
        expect(logFn).not.toHaveBeenCalled();
      });
    }
  });

  describe('meta filters', () => {
    // Uses ECS `labels` for custom key-value metadata (dot-notation path).
    const matchingMeta: LogMeta = { labels: { ruleType: 'esql' } };
    const nonMatchingMeta: LogMeta = { labels: { ruleType: 'kql' } };

    const filter: MetaFilterConfig = {
      type: 'meta',
      match: { 'labels.ruleType': 'esql' },
      level: 'debug',
    };

    beforeEach(() => {
      createLogRecordSpy.mockImplementation((level, message, meta) => {
        return { level, message, meta } as LogRecord;
      });
    });

    it('allows records at the filter level when meta matches', () => {
      logger = new TestLogger(context, LogLevel.Warn, appenderMocks, factory, [filter]);
      logger.debug('debug message', matchingMeta);

      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).toHaveBeenCalledTimes(1);
        expect(appenderMock.append).toHaveBeenCalledWith(
          expect.objectContaining({ level: LogLevel.Debug })
        );
      }
    });

    it('matches flat top-level meta keys as well as nested objects', () => {
      logger = new TestLogger(context, LogLevel.Warn, appenderMocks, factory, [filter]);
      // @ts-expect-error ECS custom meta may use flat dot-notation keys
      logger.debug('debug message', { 'labels.ruleType': 'esql' });

      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).toHaveBeenCalledTimes(1);
      }
    });

    it('does not match when config and meta value types differ under strict equality', () => {
      const numericFilter: MetaFilterConfig = {
        type: 'meta',
        match: { retryCount: 3 },
        level: 'debug',
      };
      logger = new TestLogger(context, LogLevel.Warn, appenderMocks, factory, [numericFilter]);

      // @ts-expect-error intentional type mismatch to verify strict equality
      logger.debug('debug message', { retryCount: '3' });

      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).not.toHaveBeenCalled();
      }
    });

    it('drops records at the filter level when meta does not match', () => {
      logger = new TestLogger(context, LogLevel.Warn, appenderMocks, factory, [filter]);
      logger.debug('debug message', nonMatchingMeta);

      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).not.toHaveBeenCalled();
      }
    });

    it('does not evaluate a closure message when meta does not match the filter', () => {
      logger = new TestLogger(context, LogLevel.Warn, appenderMocks, factory, [filter]);
      const messageFn = jest.fn(() => 'expensive message');

      logger.debug(messageFn, nonMatchingMeta);

      expect(messageFn).not.toHaveBeenCalled();
      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).not.toHaveBeenCalled();
      }
    });

    it('evaluates a closure message when meta matches the filter', () => {
      logger = new TestLogger(context, LogLevel.Warn, appenderMocks, factory, [filter]);
      const messageFn = jest.fn(() => 'expensive message');

      logger.debug(messageFn, matchingMeta);

      expect(messageFn).toHaveBeenCalledTimes(1);
      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).toHaveBeenCalledTimes(1);
      }
    });

    it('drops records at the filter level when meta is absent', () => {
      logger = new TestLogger(context, LogLevel.Warn, appenderMocks, factory, [filter]);
      logger.debug('debug message');

      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).not.toHaveBeenCalled();
      }
    });

    it('still passes records at the nominal level regardless of meta', () => {
      logger = new TestLogger(context, LogLevel.Warn, appenderMocks, factory, [filter]);
      logger.warn('warn message', nonMatchingMeta);
      logger.error('error message');

      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).toHaveBeenCalledTimes(2);
      }
    });

    it('short-circuits nested meta matching when the root key is absent', () => {
      logger = new TestLogger(context, LogLevel.Warn, appenderMocks, factory, [filter]);
      // @ts-expect-error ECS custom meta
      logger.debug('debug message', { unrelated: 'value' });

      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).not.toHaveBeenCalled();
      }
    });

    it('takes the most permissive matching filter when multiple filters are configured', () => {
      const traceFilter: MetaFilterConfig = {
        type: 'meta',
        match: { 'labels.ruleType': 'esql' },
        level: 'trace',
      };
      const debugFilter: MetaFilterConfig = {
        type: 'meta',
        match: { 'labels.ruleType': 'esql' },
        level: 'debug',
      };
      logger = new TestLogger(context, LogLevel.Warn, appenderMocks, factory, [
        debugFilter,
        traceFilter,
      ]);

      logger.trace('trace message', matchingMeta);

      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).toHaveBeenCalledTimes(1);
        expect(appenderMock.append).toHaveBeenCalledWith(
          expect.objectContaining({ level: LogLevel.Trace })
        );
      }
    });

    it('requires ALL match predicates to be satisfied', () => {
      const strictFilter: MetaFilterConfig = {
        type: 'meta',
        match: { 'labels.ruleType': 'esql', 'labels.scope': 'background' },
        level: 'debug',
      };
      logger = new TestLogger(context, LogLevel.Warn, appenderMocks, factory, [strictFilter]);

      logger.debug('debug message', { labels: { ruleType: 'esql' } });
      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).not.toHaveBeenCalled();
      }

      jest.clearAllMocks();

      logger.debug('debug message', { labels: { ruleType: 'esql', scope: 'background' } });
      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).toHaveBeenCalledTimes(1);
      }
    });

    describe('isLevelEnabled', () => {
      it('always reflects the nominal level, never the filter level', () => {
        logger = new TestLogger(context, LogLevel.Warn, appenderMocks, factory, [filter]);

        // The filter allows debug for matching meta, but isLevelEnabled is conservative:
        // it answers "will this logger pass this level?" without knowing meta in advance.
        expect(logger.isLevelEnabled('debug')).toBe(false);
        expect(logger.isLevelEnabled('trace')).toBe(false);
        expect(logger.isLevelEnabled('warn')).toBe(true);
      });

      it('reflects the nominal level when no filters are configured', () => {
        logger = new TestLogger(context, LogLevel.Info, appenderMocks, factory);

        expect(logger.isLevelEnabled('debug')).toBe(false);
        expect(logger.isLevelEnabled('info')).toBe(true);
      });
    });

    it('forwards records passed via log() through filter evaluation', () => {
      logger = new TestLogger(context, LogLevel.Warn, appenderMocks, factory, [filter]);

      const baseRecord = { context, timestamp: new Date(), pid: 1, message: 'direct log' };
      logger.log({ ...baseRecord, level: LogLevel.Debug, meta: matchingMeta });
      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).toHaveBeenCalledTimes(1);
      }

      jest.clearAllMocks();

      logger.log({ ...baseRecord, level: LogLevel.Debug, meta: nonMatchingMeta });
      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).not.toHaveBeenCalled();
      }
    });
  });

  describe('rate limiting', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('allows up to maxRecords per window and drops excess records without evaluating closures', () => {
      logger = new TestLogger(context, LogLevel.All, appenderMocks, factory, [], {
        maxRecords: 2,
        windowMs: 60_000,
      });

      const closure = jest.fn(() => 'expensive');
      logger.error('e1');
      logger.error('e2');
      logger.error(closure);
      logger.error('e4');

      expect(closure).not.toHaveBeenCalled();
      expect(createLogRecordSpy).toHaveBeenCalledTimes(2);
      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).toHaveBeenCalledTimes(2);
      }
    });

    it('emits a warn suppression summary on the same logger when the window rolls over after drops', () => {
      logger = new TestLogger(context, LogLevel.Error, appenderMocks, factory, [], {
        maxRecords: 2,
        windowMs: 60_000,
      });

      logger.error('e1');
      logger.error('e2');
      logger.error('e3');
      logger.error('e4');

      jest.advanceTimersByTime(60_000);
      logger.error('e5');

      expect(createLogRecordSpy).toHaveBeenCalledTimes(4);
      expect(createLogRecordSpy).toHaveBeenNthCalledWith(
        3,
        LogLevel.Warn,
        'Rate limit exceeded: dropped 2 error log record(s) in the last 60000ms',
        {
          tags: ['rate-limited'],
          labels: {
            rateLimitDroppedCount: 2,
            rateLimitDroppedLevel: 'error',
            rateLimitWindowMs: 60_000,
            rateLimitMaxRecords: 2,
          },
        }
      );
      expect(createLogRecordSpy).toHaveBeenNthCalledWith(4, LogLevel.Error, 'e5', undefined);
    });

    it('does not emit a summary when no records were dropped in the previous window', () => {
      logger = new TestLogger(context, LogLevel.All, appenderMocks, factory, [], {
        maxRecords: 2,
        windowMs: 60_000,
      });

      logger.error('e1');
      logger.error('e2');
      jest.advanceTimersByTime(60_000);
      logger.error('e3');

      expect(createLogRecordSpy).toHaveBeenCalledTimes(3);
    });

    it('buckets independently per log level and always exempts fatal', () => {
      logger = new TestLogger(context, LogLevel.All, appenderMocks, factory, [], {
        maxRecords: 1,
        windowMs: 60_000,
      });

      logger.error('e1');
      logger.error('e2'); // dropped
      logger.warn('w1'); // allowed (separate bucket)
      logger.warn('w2'); // dropped
      logger.fatal('f1'); // exempt
      logger.fatal('f2'); // exempt

      expect(createLogRecordSpy).toHaveBeenCalledTimes(4);
      expect(createLogRecordSpy).toHaveBeenNthCalledWith(1, LogLevel.Error, 'e1', undefined);
      expect(createLogRecordSpy).toHaveBeenNthCalledWith(2, LogLevel.Warn, 'w1', undefined);
      expect(createLogRecordSpy).toHaveBeenNthCalledWith(3, LogLevel.Fatal, 'f1', undefined);
      expect(createLogRecordSpy).toHaveBeenNthCalledWith(4, LogLevel.Fatal, 'f2', undefined);
    });

    it('applies rate limiting to log() and does not consume budget for filtered-out records', () => {
      const filter: MetaFilterConfig = {
        type: 'meta',
        match: { 'labels.keep': true },
        level: 'debug',
      };
      logger = new TestLogger(context, LogLevel.Warn, appenderMocks, factory, [filter], {
        maxRecords: 1,
        windowMs: 60_000,
      });

      // Filtered out by meta filter — should not consume debug bucket
      logger.debug('filtered out', { labels: { keep: false } });
      logger.debug('allowed', { labels: { keep: true } });
      logger.debug('dropped by rate limit', { labels: { keep: true } });

      const baseRecord = { context, timestamp: new Date(), pid: 1, message: 'direct' };
      logger.log({ ...baseRecord, level: LogLevel.Error });
      logger.log({ ...baseRecord, level: LogLevel.Error }); // dropped

      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).toHaveBeenCalledTimes(2);
      }
    });

    it('refills tokens continuously so records trickle through mid-window', () => {
      logger = new TestLogger(context, LogLevel.All, appenderMocks, factory, [], {
        maxRecords: 2,
        windowMs: 60_000, // 1 token every 30s
      });

      logger.error('e1'); // tokens: 1
      logger.error('e2'); // tokens: 0
      logger.error('e3'); // dropped

      jest.advanceTimersByTime(30_000); // refills 1 token
      logger.error('e4'); // allowed mid-window
      logger.error('e5'); // dropped

      expect(createLogRecordSpy).toHaveBeenCalledTimes(3);
      expect(createLogRecordSpy).toHaveBeenNthCalledWith(3, LogLevel.Error, 'e4', undefined);
    });

    it('reports actual elapsed time in delayed suppression summaries', () => {
      logger = new TestLogger(context, LogLevel.Error, appenderMocks, factory, [], {
        maxRecords: 1,
        windowMs: 60_000,
      });

      logger.error('e1');
      logger.error('e2'); // dropped at t=0

      jest.advanceTimersByTime(600_000); // 10 minutes later
      logger.error('e3');

      expect(createLogRecordSpy).toHaveBeenNthCalledWith(
        2,
        LogLevel.Warn,
        'Rate limit exceeded: dropped 1 error log record(s) in the last 600000ms',
        expect.objectContaining({
          tags: ['rate-limited'],
          labels: expect.objectContaining({ rateLimitDroppedCount: 1, rateLimitWindowMs: 60_000 }),
        })
      );
    });

    it('exempts cloned fatal LogLevel objects passed via log()', () => {
      logger = new TestLogger(context, LogLevel.All, appenderMocks, factory, [], {
        maxRecords: 1,
        windowMs: 60_000,
      });

      const clonedFatal = { id: 'fatal', value: LogLevel.Fatal.value } as LogLevel;
      const baseRecord = { context, timestamp: new Date(), pid: 1, message: 'crash' };
      logger.log({ ...baseRecord, level: clonedFatal });
      logger.log({ ...baseRecord, level: clonedFatal });

      for (const appenderMock of appenderMocks) {
        expect(appenderMock.append).toHaveBeenCalledTimes(2);
      }
    });

    it('refills accurately at exact window boundaries without floating-point drift', () => {
      logger = new TestLogger(context, LogLevel.All, appenderMocks, factory, [], {
        maxRecords: 1,
        windowMs: 1_000,
      });

      const acceptedAt: number[] = [];
      for (let t = 0; t <= 2_200; t += 100) {
        const before = createLogRecordSpy.mock.calls.length;
        logger.error(`msg-${t}`);
        if (createLogRecordSpy.mock.calls.length > before) {
          acceptedAt.push(t);
        }
        jest.advanceTimersByTime(100);
      }

      // Summary warn also calls createLogRecordSpy at t=1100 and t=2100; check error calls specifically
      const errorMessages = createLogRecordSpy.mock.calls
        .filter(([lvl]) => lvl === LogLevel.Error)
        .map(([, msg]) => msg);
      expect(errorMessages).toEqual(['msg-0', 'msg-1000', 'msg-2000']);
      expect(acceptedAt.length).toBeGreaterThanOrEqual(3);
    });
  });
});
