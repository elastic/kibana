/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import type { ESQLAstExpression } from '@elastic/esql/types';
import { EXCEPTION_MESSAGE, EXCEPTION_TYPE } from '@kbn/apm-types';
import { CRASH_FRAME_RULES, withRule, withRules } from './mobile/crash_fingerprint';
import { EXCEPTION_STACKTRACE } from './otel_data';

/** The fields of an EDOT Browser exception event the fingerprint reads. */
export const JS_ERROR_FIELDS = {
  type: EXCEPTION_TYPE,
  message: EXCEPTION_MESSAGE,
  stacktrace: EXCEPTION_STACKTRACE,
} as const;

const jsErrorColumn = (field: keyof typeof JS_ERROR_FIELDS): ESQLAstExpression =>
  esql.col(JS_ERROR_FIELDS[field]);

/**
 * The stack trace without its first lines, which are the error's `Name: message`: what one bug has
 * in common, whatever the message says. The first of the `browserStack` rules, which a query can run
 * on every error, to read what is left once per distinct stack trace.
 */
export const jsErrorStackBody = (): ESQLAstExpression =>
  withRule(jsErrorColumn('stacktrace'), CRASH_FRAME_RULES.browserStack[0]);

/**
 * The frames of an error's stack trace (`stack`, whole or `jsErrorStackBody`), read by the
 * `browserStack` rules; empty without any.
 */
export const jsErrorStackFrames = (
  stack: ESQLAstExpression = jsErrorColumn('stacktrace')
): ESQLAstExpression => withRules(stack, 'browserStack');

/**
 * The message of an error as it is grouped on when it has no frames: its first line, numbers aside,
 * as the JavaScript errors React Native reports through the native SDKs are. `NULL` without one.
 */
export const jsErrorMessageFrames = (
  message: ESQLAstExpression = jsErrorColumn('message')
): ESQLAstExpression => withRules(message, 'javascript');

/**
 * What a JS error is grouped on, besides its type, as an ES|QL expression: the frames of its stack
 * trace (`stackFrames`, so that a query can compute them once), so that one bug thrown from another
 * build or browser reads the same. An error without frames (no stack trace, or one that is only its
 * message) is grouped on its message (`messageFrames`). An empty string without either.
 */
export const jsErrorFrames = (
  stackFrames: ESQLAstExpression = jsErrorStackFrames(),
  messageFrames: ESQLAstExpression = jsErrorMessageFrames()
): ESQLAstExpression =>
  esql.exp`CASE(
    ${stackFrames} != "",
    ${stackFrames},
    COALESCE(${messageFrames}, "")
  )`;

/**
 * A JS error's group: the SHA-256 of its type and `jsErrorFrames`, so that a deploy or another
 * browser lands in the same group. An ingest-time fingerprint must apply the same rules to keep the
 * groups it replaces (https://github.com/elastic/rum-dev/issues/51). `type` is the error type's
 * column, for a query that reads the fields by another name than the Errors tab does.
 */
export const jsErrorFingerprint = (
  stackFrames: ESQLAstExpression = jsErrorStackFrames(),
  messageFrames: ESQLAstExpression = jsErrorMessageFrames(),
  type: ESQLAstExpression = jsErrorColumn('type')
): ESQLAstExpression =>
  esql.exp`SHA256(CONCAT(COALESCE(${type}, ""), "|", ${jsErrorFrames(
    stackFrames,
    messageFrames
  )}))`;
