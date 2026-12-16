/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import type { ESQLAstExpression } from '@elastic/esql/types';
import { FREEZE_KINDS, mobileColumn } from './fields';
import { isFreezeOfKind } from './freezes';

/** A regex replacement of every match, in the syntax Java (ES|QL `REPLACE`) and JavaScript share. */
export interface CrashFrameRule {
  pattern: string;
  replacement: string;
  /** Lets `.` match line breaks too. */
  dotAll?: boolean;
  /** Lets `^` and `$` match at every line. */
  multiline?: boolean;
}

/**
 * Drops the lines before a JavaScript stack's first frame, which is the error's `Name: message`: one
 * bug can vary it and it can span lines, even ending in digits like a frame does. A Chrome or Hermes
 * frame starts with `at`, a Firefox, Safari or JavaScriptCore one has no `: ` and ends in its line and
 * column, or in `[native code]` for a native function.
 */
const JAVASCRIPT_STACK_HEADER_RULE = {
  pattern:
    '^(?:(?![ \\t]+at |(?:[^:\\n]|:(?! ))*(?::\\d+:\\d+\\)?|\\[native code\\])(?:\\n|$))[^\\n]*(?:\\n|$))*',
  replacement: '',
} as const satisfies CrashFrameRule;

/**
 * Drops the frames of a browser stack (in Firefox's form) that aren't the app's code: a browser
 * extension's, a native function's (Chrome's `<anonymous>`, Safari's `[native code]`, Firefox's
 * `self-hosted`), an `eval`'s, a promise combinator's `index 0`, and a frame with no function or
 * file. Chrome keeps most of them and Firefox none. A stack of nothing else keeps them, as Grafana
 * Faro's grouping does: an extension's error is grouped on its own frames, not on its message.
 */
export const BROWSER_NOISE_FRAMES_RULE = {
  pattern:
    '^(?:@$|eval@|[^\\n]*(?:-extension://|@\\[native code\\]|@<anonymous>|@self-hosted|@index \\d+$| > (?:eval|Function)))[^\\n]*(?:\\n|$)',
  replacement: '',
  multiline: true,
} as const satisfies CrashFrameRule;

/**
 * How a crash's frames are read before they're hashed, by kind of crash. An ingest-time fingerprint
 * must apply the same rules, so that a group keeps its fingerprint when the stored one replaces it.
 */
export const CRASH_FRAME_RULES = {
  // React Native reports JavaScript errors through the same bridge frames: the error is the message
  javascript: [
    { pattern: '\\n.*', replacement: '', dotAll: true },
    { pattern: '0x[0-9a-fA-F]+|\\d+', replacement: '#' },
  ],
  // EDOT React Native's own crash record has the JavaScript stack. Hermes starts it with
  // `Name: message`: every line before the first frame goes. A rebuild moves every frame's line and
  // column
  javascriptStack: [
    JAVASCRIPT_STACK_HEADER_RULE,
    { pattern: '(?::\\d+)+(\\)?)$', replacement: '$1', multiline: true },
  ],
  // A browser's JavaScript stack, which Chrome writes as `Name: message` and `at fn (url:l:c)` frames
  // and Firefox and Safari as `fn@url:l:c` ones. Each frame is brought to Firefox's form and reduced to
  // what a release and an engine don't change: the function's last name and the file's, without
  // what a build or a deploy moves (line and column, query string, bundle hash, the folders of the
  // URL). A minifier's names are kept: they move with a build, but they are all that tells two
  // functions of one bundle apart, until source maps bring the real ones back. The engines write one bug differently (Chrome qualifies a method as
  // `Cart.price` and keeps native frames, Firefox names an anonymous callback `total/<`, Safari
  // writes `global code`, Chrome stops at 10 frames), so the frames that aren't the app's code and
  // the callers of async code are dropped, a recursion is one frame and only the first frames count,
  // as Sentry's, Grafana Faro's and PostHog's groupings do. A query reads the first two rules on
  // every error and each distinct stack, and the rest once per distinct outline: far fewer.
  browserStack: [
    JAVASCRIPT_STACK_HEADER_RULE,
    // What varies most between the stacks of one bug, so that a query can read the rest once per
    // distinct outline (`jsErrorStackOutline`): the first frame of an async origin (Chrome's
    // `at async fn`, Firefox's `async*fn` or `promise callback*fn`) and the ones below it, which are
    // what awaited or scheduled the failing code and which Chrome and Firefox keep a different number
    // of; the query string; the line and column, which a minifier or a rebuild moves; and the hash
    // of a bundler's output (`index-DiwrgTda.js`, `vendor.3f9a1c2e.chunk.js`), which has a digit or
    // a capital in it, so that `-component` is a name
    {
      pattern:
        '\\n(?:[ \\t]*at async |[A-Za-z][A-Za-z ]*\\*)[\\s\\S]*$|\\?[^\\s)]*|(?::\\d+){1,2}(?=\\)?(?:\\n|$))|[.-](?=[A-Za-z0-9_]*[0-9A-Z])[A-Za-z0-9_]{8,}(?=(?:\\.chunk)?\\.(?:[cm]?js|css)(?:[):?#\\n]|$))',
      replacement: '',
    },
    // Chrome's `at fn (url)` and anonymous `at url` are `fn@url` and `@url`
    {
      pattern: '^[ \\t]*at (?:([^\\n]*?) \\(([^\\n]*)\\)|([^\\n]*))$',
      replacement: '$1@$2$3',
      multiline: true,
    },
    BROWSER_NOISE_FRAMES_RULE,
    // The fragment (which follows a URL, never a space or a dot, as a private method `Foo.#bar` has),
    // the marker of the origin of a Firefox async or callback frame (`async*`, `promise callback*`),
    // and the newline that ends a Firefox stack, which Chrome's doesn't have
    {
      pattern: '(?<=[^\\s.(])#[^\\s)]*|^[A-Za-z][A-Za-z ]*\\*|\\n+(?![\\s\\S])',
      replacement: '',
      multiline: true,
    },
    // The function's last name: without `new`, Chrome's `[as alias]` and its receiver (`Cart.price`,
    // `Object.submit`), and none for an anonymous one (Chrome's `<anonymous>`, Firefox's `total/<` named
    // after its caller, Safari's `global code`), which the engines don't agree on
    {
      pattern:
        '^new |\\s\\[as [^\\]]*\\](?=@)|^[^@\\n]*<(?:anonymous>)?(?=@)|^(?:global|module) code(?=@)|^[^@\\n]*\\.(?=[^.@\\n]*@)',
      replacement: '',
      multiline: true,
    },
    // A page's URL, which an inline script's frame has instead of a file and which names the route,
    // a blob's URL, then the folders of a script's URL
    {
      pattern:
        '[a-zA-Z][a-zA-Z0-9+.-]*://[^\\s()]*/[^\\s()./]*(?=\\)|$)|blob:[^\\s()]*|[a-zA-Z][a-zA-Z0-9+.-]*://[^\\s()]*/',
      replacement: '',
      multiline: true,
    },
    // A recursion is one frame: its depth is the data's, and an engine's limit stops it sooner. Only
    // a named function's: anonymous frames of one file are as likely different functions
    { pattern: '^([^@\\n][^\\n]*)(?:\\n\\1$)+', replacement: '$1', multiline: true },
    // The first frames only, which a bug has in common wherever it was called from and however deep
    // an engine goes
    { pattern: '^((?:[^\\n]*\\n){5}[^\\n]*)\\n[\\s\\S]*$', replacement: '$1' },
  ],
  // The first line of a browser error's message, as it is grouped on without a stack: what varies in
  // it from one failure to the next is a URL, an e-mail address, an id, a number or the name in
  // quotes, as Sentry, Datadog and PostHog mask them
  browserMessage: [
    { pattern: '\\n.*', replacement: '', dotAll: true },
    { pattern: '^Uncaught (?:\\(in promise\\) )?', replacement: '' },
    { pattern: '[a-zA-Z][a-zA-Z0-9+.-]{0,32}://[^\\s\'"`<>]*', replacement: '<url>' },
    { pattern: '[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+', replacement: '<email>' },
    {
      pattern: '\\b[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\\b',
      replacement: '<uuid>',
    },
    { pattern: '\\b(?:0[xX][0-9a-fA-F]+|[0-9a-fA-F]{8,})\\b', replacement: '<hex>' },
    { pattern: '(?<!\\w)(?:\'[^\']*\'|"[^"]*")', replacement: "'*'" },
    { pattern: '\\d+', replacement: '#' },
    { pattern: '^(.{200}).+$', replacement: '$1' },
  ],
  // EDOT iOS sends an unsymbolicated PLCrashReporter excerpt, whose load addresses change per
  // launch. A report without a crashed thread has no frames, as its header changes with each crash
  ios: [
    { pattern: '\\r', replacement: '' },
    {
      pattern:
        '^(?:.*?(?:Last Exception Backtrace:|Thread \\d+ Crashed:)\\n(.*?)(?:\\n\\n.*)?|.*)$',
      replacement: '$1',
      dotAll: true,
    },
    { pattern: '0x[0-9a-f]+ 0x[0-9a-f]+ ', replacement: '' },
    // A symbolicated frame has one address before its symbol, which also moves with every launch
    { pattern: '0x[0-9a-f]+ ', replacement: '' },
    { pattern: ' +', replacement: ' ' },
    // A report without frames must not share a group with a crash of its type without a stack trace.
    // Without a `|`, which would let a crash of another type hash the same
    { pattern: '^$', replacement: 'ios:' },
  ],
  // EDOT iOS hangs: the main thread's frames under a `Thread 0 (main thread):` line. An
  // unsymbolicated frame's load addresses move with every launch, but its offset into the image is
  // the only thing telling where it blocked. A symbolicated frame keeps its symbol, without the
  // offset into it, which moves as the main thread spins in the same function
  hang: [
    { pattern: '^[^\\n]*\\n?', replacement: '' },
    { pattern: '0x[0-9a-fA-F]+ 0x[0-9a-fA-F]+ ', replacement: '' },
    { pattern: '0x[0-9a-fA-F]+ (.*) \\+ \\d+$', replacement: '$1', multiline: true },
    { pattern: ' +', replacement: ' ' },
  ],
  // JVM traces, and EDOT Android ANRs: the first line repeats the message, a cause's message and how
  // many frames it shares vary per crash (ids, object hashes), and line numbers change with every
  // build
  jvm: [
    { pattern: '^[^\\n]*\\n?', replacement: '' },
    {
      pattern: '^([ \\t]*(?:Caused by|Suppressed): [^:\\n]+):.*$',
      replacement: '$1',
      multiline: true,
    },
    { pattern: '^([ \\t]*)\\.\\.\\. \\d+ more$', replacement: '$1... more', multiline: true },
    { pattern: ':\\d+\\)', replacement: ')' },
  ],
} as const satisfies Record<string, readonly CrashFrameRule[]>;

export type CrashKind = keyof typeof CRASH_FRAME_RULES;

/** Longest crash fingerprint a route or URL takes: a computed one is 64 characters. */
export const MAX_CRASH_FINGERPRINT_LENGTH = 256;

/** `exception.type` suffix of the JavaScript errors React Native reports through the native SDKs. */
export const JAVASCRIPT_EXCEPTION_SUFFIX = 'JavascriptException';
/** `elastic.exception.source` of the JavaScript errors EDOT React Native reports itself. */
export const JAVASCRIPT_EXCEPTION_SOURCE = 'javascript';

/**
 * Whether a crash is a JavaScript error of React Native, reported through the native SDKs or by
 * EDOT React Native itself. `NULL` when neither field is set.
 */
export const isJavascriptCrash = (): ESQLAstExpression =>
  esql.exp`${mobileColumn('exceptionType')} LIKE ${`*${JAVASCRIPT_EXCEPTION_SUFFIX}`}
    OR ${mobileColumn('exceptionSource')} == ${JAVASCRIPT_EXCEPTION_SOURCE}`;

/**
 * The release in a PLCrashReporter report's `Version:` line, e.g. `8.4.0` of `8.4.0 (840)`, or an
 * empty string without one. EDOT iOS sends a crash on the next launch, with that launch's resource,
 * so the report's release is the one that crashed.
 */
export const IOS_REPORT_RELEASE_RULE = {
  pattern: '^(?:.*?\\nVersion: +(\\S+))?.*$',
  replacement: '$1',
  dotAll: true,
} as const satisfies CrashFrameRule;

/**
 * The OS version in a PLCrashReporter report's `OS Version:` line, e.g. `17.6.1` of
 * `iPhone OS 17.6.1 (21G93)`, or an empty string without one: the OS that crashed, which the next
 * launch's resource may have updated.
 */
export const IOS_REPORT_OS_VERSION_RULE = {
  pattern: '^(?:.*?\\nOS Version: +[^0-9\\n]*([0-9][0-9.]*).*|.*)$',
  replacement: '$1',
  dotAll: true,
} as const satisfies CrashFrameRule;

/** How a PLCrashReporter text report starts, which no exception's message or frames do. */
export const IOS_REPORT_MARKER = 'Incident Identifier:';

/**
 * Whether a crash is an EDOT iOS report, by how its stack trace starts rather than a line anywhere
 * in it, which an error message can repeat. PLCrashReporter runs without symbolication, so its
 * frames are offsets into binaries, which a rebuild moves.
 */
export const isIosReport = (): ESQLAstExpression =>
  esql.exp`${mobileColumn('exceptionStacktrace')} LIKE ${`${IOS_REPORT_MARKER}*`}`;

/** A rule's flags as Java's inline flags, e.g. `(?s)`, which JavaScript takes as `RegExp` flags. */
export const crashFrameRuleFlags = ({ dotAll, multiline }: CrashFrameRule): string =>
  `${dotAll ? 's' : ''}${multiline ? 'm' : ''}`;

/** `input` with every match of `rule` replaced, as ES|QL. */
export const withRule = (input: ESQLAstExpression, rule: CrashFrameRule): ESQLAstExpression => {
  const flags = crashFrameRuleFlags(rule);
  return esql.exp`REPLACE(${input}, ${flags ? `(?${flags})${rule.pattern}` : rule.pattern}, ${
    rule.replacement
  })`;
};

/** `input` with the rules of `kind` applied in order, as ES|QL. */
export const withRules = (input: ESQLAstExpression, kind: CrashKind): ESQLAstExpression =>
  CRASH_FRAME_RULES[kind].reduce<ESQLAstExpression>(withRule, input);

const fromIosReport = (rule: CrashFrameRule): ESQLAstExpression =>
  esql.exp`CASE(${isIosReport()}, ${withRule(mobileColumn('exceptionStacktrace'), rule)}, NULL)`;

/**
 * The release in an EDOT iOS report's `Version:` line, as an ES|QL expression: `NULL` for other
 * crashes, and an empty string for a report without one.
 */
export const reportRelease = (): ESQLAstExpression => fromIosReport(IOS_REPORT_RELEASE_RULE);

/** The OS version in an EDOT iOS report's `OS Version:` line, as `reportRelease` reads its release. */
export const reportOsVersion = (): ESQLAstExpression => fromIosReport(IOS_REPORT_OS_VERSION_RULE);

/**
 * The frames a crash is grouped on, as an ES|QL expression. A JavaScript error EDOT React Native
 * reports itself is grouped on its stack, or on its message without frames, as the ones React
 * Native reports through the native SDKs are. A hang is grouped on its main thread's frames.
 */
export const crashFrames = (): ESQLAstExpression => {
  const isJavascriptSource = esql.exp`${mobileColumn(
    'exceptionSource'
  )} == ${JAVASCRIPT_EXCEPTION_SOURCE}`;
  const javascriptStack = withRules(mobileColumn('exceptionStacktrace'), 'javascriptStack');
  return esql.exp`CASE(
    ${isJavascriptSource} AND ${javascriptStack} != "",
    ${javascriptStack},
    ${isJavascriptCrash()},
    ${withRules(mobileColumn('exceptionMessage'), 'javascript')},
    ${isIosReport()},
    ${withRules(mobileColumn('exceptionStacktrace'), 'ios')},
    ${isFreezeOfKind(FREEZE_KINDS.hang)},
    ${withRules(mobileColumn('exceptionStacktrace'), 'hang')},
    ${withRules(mobileColumn('exceptionStacktrace'), 'jvm')}
  )`;
};

/**
 * The first of a crash's frames as `crashFrames` reads them, without a hang frame's index or a JVM
 * frame's `at`, e.g. `RideIos + 112` or `com.example.Feed.load(Feed.java)`.
 */
export const TOP_FRAME_RULE = {
  pattern: '^[ \\t]*(?:at |\\d+ )?([^\\n]*).*$',
  replacement: '$1',
  dotAll: true,
} as const satisfies CrashFrameRule;

/**
 * A crash's first frame, as an ES|QL expression: what tells apart the groups of a type whose
 * message varies with each crash, as a freeze's duration. An empty string without frames.
 */
export const topFrame = (): ESQLAstExpression => withRule(crashFrames(), TOP_FRAME_RULE);

/**
 * A crash's group: the stored fingerprint, or the SHA-256 of its type and frames, so that a rebuild or
 * another launch of the same crash lands in the same group. The computed one is temporary: an
 * ingest-time fingerprint will replace it (https://github.com/elastic/rum-dev/issues/51).
 */
export const crashFingerprint = (): ESQLAstExpression =>
  esql.exp`COALESCE(${mobileColumn('exceptionFingerprint')}, ${computedCrashFingerprint()})`;

/** The SHA-256 of a crash's type and frames, which an ingest-time fingerprint must store too. */
export const computedCrashFingerprint = (): ESQLAstExpression =>
  esql.exp`SHA256(CONCAT(COALESCE(${mobileColumn(
    'exceptionType'
  )}, ""), "|", COALESCE(${crashFrames()}, "")))`;

/** Whether `fingerprint` can be a computed one, which ES|QL's SHA256 prints as lowercase hex. */
export const canBeComputedFingerprint = (fingerprint: string): boolean =>
  /^[0-9a-f]{64}$/.test(fingerprint);
