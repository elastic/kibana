/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceNode, ServiceRuntime } from '../scenarios';
import type { LogLine } from './log_formats';
import { describeError, formatLogLine } from './log_formats';

const createService = (runtime: ServiceRuntime): ServiceNode => ({
  name: 'fraud-check',
  runtime,
  version: '1.0.0',
  namespace: 'claims',
  infraDeps: [],
  messages: { success: ['ok'], error: ['failed'] },
});

const LINE: LogLine = {
  timeMs: Date.UTC(2026, 0, 1, 12, 30, 45, 123),
  level: 'warn',
  message: 'Slow request: POST /claims took 80ms',
  fields: { 'http.route': '/claims', duration_ms: 80.5 },
  traceId: 'aaaabbbbccccddddaaaabbbbccccdddd',
  spanId: '0011223344556677',
};

describe('formatLogLine', () => {
  it('writes Node.js lines as pino JSON', () => {
    expect(JSON.parse(formatLogLine(createService('node'), LINE))).toEqual({
      level: 40,
      time: LINE.timeMs,
      'http.route': '/claims',
      duration_ms: 80.5,
      trace_id: LINE.traceId,
      span_id: LINE.spanId,
      msg: LINE.message,
    });
  });

  it('writes Go lines as logfmt, quoting what has spaces', () => {
    expect(formatLogLine(createService('go'), LINE)).toBe(
      'time=2026-01-01T12:30:45.123Z level=WARN msg="Slow request: POST /claims took 80ms" ' +
        `http.route=/claims duration_ms=80.5 trace_id=${LINE.traceId} span_id=${LINE.spanId}`
    );
  });

  it('writes Java lines in the Spring Boot pattern with the trace context', () => {
    expect(formatLogLine(createService('java'), LINE)).toBe(
      `2026-01-01T12:30:45.123Z  WARN [fraud-check,${LINE.traceId},${LINE.spanId}] 1 --- ` +
        '[nio-8080-exec-8] c.e.fraudcheck.RequestHandler : ' +
        'Slow request: POST /claims took 80ms http.route=/claims duration_ms=80.5'
    );
  });

  it('writes Python lines in the logging module format', () => {
    expect(formatLogLine(createService('python'), LINE)).toBe(
      '2026-01-01 12:30:45,123 WARNING [fraudcheck.handlers] ' +
        `[trace_id=${LINE.traceId} span_id=${LINE.spanId}] ` +
        'Slow request: POST /claims took 80ms http.route=/claims duration_ms=80.5'
    );
  });

  it('leaves the trace context out of a line logged outside a request', () => {
    const { traceId, spanId, ...background } = LINE;

    for (const runtime of ['node', 'go', 'java', 'python'] as const) {
      expect(formatLogLine(createService(runtime), background)).not.toContain('trace');
    }
  });

  it.each(['java', 'python'] as const)('prints the stack trace under a %s error', (runtime) => {
    const service = createService(runtime);
    const error = describeError(service, 'scoring model did not answer');

    const [first, ...rest] = formatLogLine(service, { ...LINE, level: 'error', error }).split('\n');

    expect(first).toContain('ERROR');
    expect(rest.join('\n')).toBe(error.stacktrace);
    expect(error.stacktrace).toContain('fraudcheck');
  });

  it('puts a Node.js error in the JSON object and a Go error in a pair', () => {
    const nodeError = describeError(createService('node'), 'boom');
    const goError = describeError(createService('go'), 'went wrong');

    expect(
      JSON.parse(formatLogLine(createService('node'), { ...LINE, error: nodeError })).err
    ).toEqual({ type: 'Error', message: 'boom', stack: nodeError.stacktrace });
    expect(goError.stacktrace).toBeUndefined();
    expect(formatLogLine(createService('go'), { ...LINE, error: goError })).toMatch(
      / error="went wrong"$/
    );
  });
});
