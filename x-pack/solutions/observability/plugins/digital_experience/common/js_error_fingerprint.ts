/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import type { ESQLAstExpression } from '@elastic/esql/types';
import { EXCEPTION_MESSAGE, EXCEPTION_TYPE } from '@kbn/apm-types';
import {
  BROWSER_NOISE_FRAMES_RULE,
  CRASH_FRAME_RULES,
  withRule,
  withRules,
  type CrashFrameRule,
} from './mobile/crash_fingerprint';
import { EXCEPTION_STACKTRACE, attributeField } from './otel_data';

export const JS_ERROR_FINGERPRINT_VERSION = 1;

/** The fields of an EDOT Browser exception event the fingerprint reads. */
export const JS_ERROR_FIELDS = {
  type: EXCEPTION_TYPE,
  message: EXCEPTION_MESSAGE,
  stacktrace: EXCEPTION_STACKTRACE,
  fingerprint: attributeField('browser.error.fingerprint'),
  fingerprintVersion: attributeField('browser.error.fingerprint_version'),
} as const;

export const JS_ERROR_STACK_COLUMNS = {
  storedFingerprint: 'stored_fingerprint',
  stackBody: 'stack_body',
  stackOutline: 'stack_outline',
  stackFrames: 'stack_frames',
  noFramesMessage: 'no_frames_message',
} as const;

const jsErrorColumn = (field: keyof typeof JS_ERROR_FIELDS): ESQLAstExpression =>
  esql.col(JS_ERROR_FIELDS[field]);

/**
 * The stack trace without its first lines, which are the error's `Name: message`: what one bug has
 * in common, whatever the message says. The first of the `browserStack` rules, which a query can run
 * on every error, to read what is left once per distinct stack trace.
 */
export const jsErrorStackBody = (
  stack: ESQLAstExpression = jsErrorColumn('stacktrace')
): ESQLAstExpression => withRule(stack, CRASH_FRAME_RULES.browserStack[0]);

/**
 * A stack body (`jsErrorStackBody`) without what varies most between the stacks of one bug: its
 * positions, query strings, bundle hashes and async callers. The second of the `browserStack` rules, which a query
 * can run once per distinct body, to read the rest once per distinct outline: far fewer.
 */
export const jsErrorStackOutline = (body: ESQLAstExpression): ESQLAstExpression =>
  withRule(body, CRASH_FRAME_RULES.browserStack[1]);

const withRuleList = (input: ESQLAstExpression, rules: readonly CrashFrameRule[]) =>
  rules.reduce<ESQLAstExpression>((text, rule) => withRule(text, rule), input);

/**
 * The `browserStack` rules from the `from`th on, as ES|QL: the app's frames, or every frame when
 * the stack has nothing but code that isn't the app's (`BROWSER_NOISE_FRAMES_RULE`).
 */
const browserStackFrames = (input: ESQLAstExpression, from: number): ESQLAstExpression => {
  const rules = CRASH_FRAME_RULES.browserStack.slice(from);
  const appFrames = withRuleList(input, rules);
  const allFrames = withRuleList(
    input,
    rules.filter((rule) => rule !== BROWSER_NOISE_FRAMES_RULE)
  );
  return esql.exp`CASE(${appFrames} != "", ${appFrames}, ${allFrames})`;
};

/** The frames of a stack's outline (`jsErrorStackOutline`): the rest of the `browserStack` rules. */
export const jsErrorOutlineFrames = (outline: ESQLAstExpression): ESQLAstExpression =>
  browserStackFrames(outline, 2);

/**
 * The frames of an error's stack trace (`stack`, whole or `jsErrorStackBody`), read by the
 * `browserStack` rules; empty without any.
 */
export const jsErrorStackFrames = (
  stack: ESQLAstExpression = jsErrorColumn('stacktrace')
): ESQLAstExpression => browserStackFrames(stack, 0);

/**
 * The message of an error as it is grouped on when it has no stack body: its first line, without what
 * varies from one failure to the next (URLs, ids, numbers, quoted names). `NULL` without one.
 */
export const jsErrorMessageFrames = (
  message: ESQLAstExpression = esql.exp`CASE(COALESCE(${jsErrorStackBody()}, "") == "", ${jsErrorColumn('message')}, NULL)`
): ESQLAstExpression => withRules(message, 'browserMessage');

/** Pass null into the regexes for already fingerprinted errors, keeping the raw fields for examples. */
export const jsErrorGroupingInputs = (
  stacktrace: ESQLAstExpression = jsErrorColumn('stacktrace'),
  message: ESQLAstExpression = jsErrorColumn('message')
): {
  storedFingerprint: ESQLAstExpression;
  stackBody: ESQLAstExpression;
  noFramesMessage: ESQLAstExpression;
} => {
  const fingerprint = esql.exp`TO_STRING(${jsErrorColumn('fingerprint')})`;
  const version = esql.exp`TO_STRING(${jsErrorColumn('fingerprintVersion')})`;
  const stored = esql.col(JS_ERROR_STACK_COLUMNS.storedFingerprint);
  const body = esql.col(JS_ERROR_STACK_COLUMNS.stackBody);
  return {
    storedFingerprint: esql.exp`CASE(${version} == ${String(JS_ERROR_FINGERPRINT_VERSION)} AND ${fingerprint} != "", ${fingerprint}, NULL)`,
    stackBody: jsErrorStackBody(esql.exp`CASE(${stored} IS NULL, ${stacktrace}, NULL)`),
    noFramesMessage: jsErrorMessageFrames(
      esql.exp`CASE(${stored} IS NULL AND COALESCE(${body}, "") == "", ${message}, NULL)`
    ),
  };
};

/**
 * What a JS error is grouped on, besides its type, as an ES|QL expression: the frames of its stack
 * trace (`stackFrames`, so that a query can compute them once), so that one bug thrown from another
 * build or browser reads the same. An error without a stack body (no stack trace, or one that is only its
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
