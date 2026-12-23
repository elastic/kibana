/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceNode, ServiceRuntime } from '../scenarios';

export type LogLineLevel = 'debug' | 'info' | 'warn' | 'error';

/** The key/value pairs a logging call was given beside its message. */
export type LogLineFields = Readonly<Record<string, string | number | boolean>>;

/** An exception as a service's runtime reports it. */
export interface LoggedError {
  /** The exception class, or what stands in for one in the language. */
  type: string;
  message: string;
  /** The stack trace as the runtime prints it; Go errors carry none. */
  stacktrace?: string;
}

/** One call to a service's logger, before it is written out in the service's format. */
export interface LogLine {
  timeMs: number;
  level: LogLineLevel;
  message: string;
  fields?: LogLineFields;
  /** The span the call was made in, which tracing-aware loggers add to the line. */
  traceId?: string;
  spanId?: string;
  error?: LoggedError;
}

/** A name that is valid as a package or module in every language: `fraud-check` is `fraudcheck`. */
const toPackageName = (service: string): string => service.replace(/[^a-z0-9]/gi, '').toLowerCase();

/** The error a service raises when it cannot do its work, in the idiom of its language. */
export const describeError = ({ name, runtime }: ServiceNode, message: string): LoggedError => {
  const packageName = toPackageName(name);
  switch (runtime) {
    case 'java':
      return {
        type: 'java.lang.IllegalStateException',
        message,
        stacktrace: [
          `java.lang.IllegalStateException: ${message}`,
          `\tat com.example.${packageName}.RequestHandler.handle(RequestHandler.java:112)`,
          `\tat com.example.${packageName}.api.Controller.process(Controller.java:57)`,
          '\tat java.base/java.util.concurrent.ThreadPoolExecutor.runWorker(ThreadPoolExecutor.java:1144)',
          '\tat java.base/java.lang.Thread.run(Thread.java:1583)',
        ].join('\n'),
      };
    case 'python':
      return {
        type: 'RuntimeError',
        message,
        stacktrace: [
          'Traceback (most recent call last):',
          `  File "/app/${packageName}/handlers.py", line 88, in handle`,
          '    result = self.process(request)',
          `  File "/app/${packageName}/service.py", line 141, in process`,
          '    raise RuntimeError(reason)',
          `RuntimeError: ${message}`,
        ].join('\n'),
      };
    case 'node':
      return {
        type: 'Error',
        message,
        stacktrace: [
          `Error: ${message}`,
          '    at RequestHandler.handle (/app/src/handlers.js:112:15)',
          '    at Router.dispatch (/app/src/router.js:57:22)',
          '    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)',
        ].join('\n'),
      };
    case 'go':
      return { type: '*errors.errorString', message };
  }
};

const quoteIfNeeded = (text: string): string => (/[\s"=]/.test(text) ? JSON.stringify(text) : text);

const toPairs = (fields: LogLineFields = {}): string[] =>
  Object.entries(fields).map(([name, value]) => `${name}=${quoteIfNeeded(String(value))}`);

/** pino's numeric levels. */
const PINO_LEVELS: Readonly<Record<LogLineLevel, number>> = {
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
};

/** pino, as Node.js services log: one JSON object per line. */
const formatNode = ({ timeMs, level, message, fields, traceId, spanId, error }: LogLine): string =>
  JSON.stringify({
    level: PINO_LEVELS[level],
    time: Math.floor(timeMs),
    ...fields,
    ...(traceId ? { trace_id: traceId, span_id: spanId } : {}),
    ...(error
      ? { err: { type: error.type, message: error.message, stack: error.stacktrace } }
      : {}),
    msg: message,
  });

/** log/slog's text handler, as Go services log: logfmt. */
const formatGo = ({ timeMs, level, message, fields, traceId, spanId, error }: LogLine): string =>
  [
    `time=${new Date(timeMs).toISOString()}`,
    `level=${level.toUpperCase()}`,
    `msg=${quoteIfNeeded(message)}`,
    ...toPairs(fields),
    ...(traceId ? [`trace_id=${traceId}`, `span_id=${spanId}`] : []),
    ...(error ? [`error=${quoteIfNeeded(error.message)}`] : []),
  ].join(' ');

/** Spring Boot's default Logback pattern, with the trace context it adds to it. */
const formatJava = (
  { name }: ServiceNode,
  { timeMs, level, message, fields, traceId, spanId, error }: LogLine
): string => {
  // Requests are handled by a pool of ten threads; which one follows from the span.
  const thread = spanId
    ? `nio-8080-exec-${(parseInt(spanId.slice(0, 4), 16) % 10) + 1}`
    : 'scheduling-1';
  const context = traceId ? ` [${name},${traceId},${spanId}]` : '';
  const line = [
    `${new Date(timeMs).toISOString()} ${level.toUpperCase().padStart(5)}${context} 1 ---`,
    `[${thread}] c.e.${toPackageName(name)}.RequestHandler :`,
    message,
    ...toPairs(fields),
  ].join(' ');
  return error?.stacktrace ? `${line}\n${error.stacktrace}` : line;
};

const PYTHON_LEVELS: Readonly<Record<LogLineLevel, string>> = {
  debug: 'DEBUG',
  info: 'INFO',
  warn: 'WARNING',
  error: 'ERROR',
};

/** Python's `logging` with the usual `asctime levelname [name] message` format. */
const formatPython = (
  { name }: ServiceNode,
  { timeMs, level, message, fields, traceId, spanId, error }: LogLine
): string => {
  const [date, time] = new Date(timeMs).toISOString().replace('Z', '').split('T');
  const line = [
    `${date} ${time.replace('.', ',')}`,
    PYTHON_LEVELS[level],
    `[${toPackageName(name)}.handlers]`,
    ...(traceId ? [`[trace_id=${traceId} span_id=${spanId}]`] : []),
    message,
    ...toPairs(fields),
  ].join(' ');
  return error?.stacktrace ? `${line}\n${error.stacktrace}` : line;
};

const FORMATTERS: Readonly<
  Record<ServiceRuntime, (service: ServiceNode, line: LogLine) => string>
> = {
  node: (_service, line) => formatNode(line),
  go: (_service, line) => formatGo(line),
  java: formatJava,
  python: formatPython,
};

/** Writes a log line out the way the usual logging library of the service's language does. */
export const formatLogLine = (service: ServiceNode, line: LogLine): string =>
  FORMATTERS[service.runtime](service, line);
