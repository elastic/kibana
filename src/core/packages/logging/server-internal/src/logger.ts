/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import apmAgent from 'elastic-apm-node';
import { trace } from '@opentelemetry/api';
import type {
  Appender,
  LoggerFactory,
  LogLevel,
  LogMeta,
  LogRecord,
  MetaFilterConfig,
} from '@kbn/logging';
import type { LogRateLimitOptions } from '@kbn/core-logging-common-internal';
import { AbstractLogger } from '@kbn/core-logging-common-internal';
import type { GlobalContext } from './global_context';
import { mergeGlobalContext } from './global_context';

function isError(x: any): x is Error {
  return x instanceof Error;
}

/** @internal */
export class BaseLogger extends AbstractLogger {
  constructor(
    context: string,
    level: LogLevel,
    appenders: Appender[],
    factory: LoggerFactory,
    filters: ReadonlyArray<MetaFilterConfig> = [],
    rateLimit?: LogRateLimitOptions,
    private readonly getGlobalContext?: () => GlobalContext
  ) {
    super(context, level, appenders, factory, filters, rateLimit);
  }

  protected override createSummaryMeta(summaryMeta: LogMeta): LogMeta {
    return this.getGlobalContext
      ? (mergeGlobalContext(this.getGlobalContext(), summaryMeta) ?? summaryMeta)
      : summaryMeta;
  }
  protected createLogRecord<Meta extends LogMeta>(
    level: LogLevel,
    errorOrMessage: string | Error,
    meta?: Meta
  ): LogRecord {
    if (isError(errorOrMessage)) {
      return {
        context: this.context,
        error: errorOrMessage,
        level,
        message: errorOrMessage.message,
        meta,
        timestamp: new Date(),
        pid: process.pid,
        ...this.getTraceIds(),
      };
    }

    return {
      context: this.context,
      level,
      message: errorOrMessage,
      meta,
      timestamp: new Date(),
      pid: process.pid,
      ...this.getTraceIds(),
    };
  }

  private getTraceIds() {
    return {
      spanId: apmAgent.currentTraceIds['span.id'] ?? trace.getActiveSpan()?.spanContext().spanId,
      traceId: apmAgent.currentTraceIds['trace.id'] ?? trace.getActiveSpan()?.spanContext().traceId,
      transactionId: apmAgent.currentTraceIds['transaction.id'], // TODO we cannot obtain OTel's root span ID yet
    };
  }
}
