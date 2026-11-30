/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LogLevel, type LogEventId } from '@configcat/sdk';
import { loggerMock } from '@kbn/logging-mocks';
import { ConfigCatLoggerWrapper } from './config_cat_logger_wrapper';

describe('ConfigCatLoggerWrapper', () => {
  const eventId = 1000 as LogEventId;
  let logger: ReturnType<typeof loggerMock.create>;
  let wrapper: ConfigCatLoggerWrapper;

  beforeEach(() => {
    logger = loggerMock.create();
    logger.isLevelEnabled.mockReturnValue(true);
    wrapper = new ConfigCatLoggerWrapper(logger);
  });

  test.each([
    [LogLevel.Debug, 'debug'],
    [LogLevel.Info, 'info'],
    [LogLevel.Warn, 'warn'],
    [LogLevel.Error, 'error'],
  ] as const)('maps ConfigCat level %s to %s', (level, kibanaLevel) => {
    const error = new Error('Something went wrong');
    wrapper.log(level, eventId, 'my message', error);
    expect(logger[kibanaLevel]).toHaveBeenCalledWith('my message', { eventId, error });
  });

  test('does not log when the level is off', () => {
    wrapper.log(LogLevel.Off, eventId, 'my message');
    expect(logger.isLevelEnabled).not.toHaveBeenCalled();
  });

  test('does not log when the level is disabled', () => {
    logger.isLevelEnabled.mockReturnValue(false);
    wrapper.log(LogLevel.Info, eventId, 'my message');
    expect(logger.info).not.toHaveBeenCalled();
  });

  test('uses the default formatted message of structured messages', () => {
    wrapper.log(LogLevel.Info, eventId, {
      defaultFormattedMessage: 'formatted message',
    } as unknown as string);
    expect(logger.info).toHaveBeenCalledWith('formatted message', {
      eventId,
      error: undefined,
    });
  });
});
