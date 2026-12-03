/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LogLevel, type IConfigCatLogger, type LogEventId, type LogMessage } from '@configcat/sdk';
import type { Logger, LogLevelId } from '@kbn/logging';

export class ConfigCatLoggerWrapper implements IConfigCatLogger {
  constructor(private readonly logger: Logger) {}

  log(level: LogLevel, eventId: LogEventId, message: LogMessage, exception?: any): void {
    let logLevel: LogLevelId = 'all';
    switch (level) {
      case LogLevel.Debug:
        logLevel = 'debug';
        break;
      case LogLevel.Info:
        logLevel = 'info';
        break;
      case LogLevel.Warn:
        logLevel = 'warn';
        break;
      case LogLevel.Error:
        logLevel = 'error';
        break;
      case LogLevel.Off:
        logLevel = 'off';
        break;
    }

    if (logLevel !== 'off' && this.logger.isLevelEnabled(logLevel)) {
      if (typeof message === 'object' && 'defaultFormattedMessage' in message) {
        message = message.defaultFormattedMessage;
      }
      this.logger[logLevel](message, { eventId, error: exception });
    }
  }
}
