/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import { jsErrorFingerprint } from './js_error_fingerprint';
import { BROWSER_STACKS } from './js_error_fingerprint.real_stacks.test_helpers';
import {
  EXPECTED_JS_ERROR_FINGERPRINTS,
  JS_ERROR_CASES,
  jsErrorFingerprintOf,
  jsErrorFramesOf,
} from './js_error_fingerprint.test_helpers';

type CaseName = keyof typeof JS_ERROR_CASES;

const fingerprintOf = (name: CaseName) => jsErrorFingerprintOf(JS_ERROR_CASES[name]);

describe('JS error fingerprint rules', () => {
  // The expected fingerprints are Elasticsearch's: the Scout API spec `errors.spec.ts` indexes
  // these cases and checks the ES|QL computes them, so this copy can't drift from it.
  it.each(Object.keys(JS_ERROR_CASES) as CaseName[])(
    'gives %s the fingerprint Elasticsearch computes',
    (name) => {
      expect(fingerprintOf(name)).toBe(EXPECTED_JS_ERROR_FINGERPRINTS[name]);
    }
  );

  it('reads a Chrome stack as frames in Firefox form, without line, column, folders, query or bundle hash', () => {
    expect(jsErrorFramesOf(JS_ERROR_CASES.chromeBuildA)).toBe(
      [
        'submitTransfer@index.js',
        'onClick@vendor.chunk.js',
        '@index.js',
        'loadPayees@app.min.js',
      ].join('\n')
    );
  });

  it('groups one bug thrown from another build, whose bundle hashes, columns and URLs differ', () => {
    expect(fingerprintOf('chromeBuildA')).toBe(fingerprintOf('chromeBuildB'));
  });

  it('groups a Firefox stack of plain functions with the same bug in Chrome, whatever its message', () => {
    expect(fingerprintOf('firefoxBuildA')).toBe(fingerprintOf('chromeBuildA'));
    expect(fingerprintOf('firefoxBuildB')).toBe(fingerprintOf('chromeBuildA'));
    expect(fingerprintOf('chromeOtherMessage')).toBe(fingerprintOf('chromeBuildA'));
  });

  describe('stacks as Chromium, Firefox and WebKit write them', () => {
    const fingerprintOfStack = (stacktrace: string) =>
      jsErrorFingerprintOf({ type: 'TypeError', message: 'm', stacktrace });

    it.each(['chromium', 'firefox', 'webkit'] as const)(
      'groups the bug of two builds in %s',
      (engine) => {
        const { buildA, buildB } = BROWSER_STACKS[engine];
        expect(fingerprintOfStack(buildA)).toBe(fingerprintOfStack(buildB));
      }
    );

    // Each engine writes its own frames: Chrome qualifies methods and keeps native frames, Firefox
    // names an anonymous callback after its caller, and Safari leaves out a tail call's caller. A bug
    // is one group in each engine, not across them.
    it('gives each engine its own group', () => {
      const fingerprints = new Set(
        Object.values(BROWSER_STACKS).map(({ buildA }) => fingerprintOfStack(buildA))
      );
      expect(fingerprints.size).toBe(3);
    });
  });

  it('splits another caller and another type', () => {
    expect(fingerprintOf('chromeOtherCaller')).not.toBe(fingerprintOf('chromeBuildA'));
    expect(fingerprintOf('chromeOtherType')).not.toBe(fingerprintOf('chromeBuildA'));
  });

  it('reads a Safari frame as Firefox does, and a native function without a file', () => {
    expect(jsErrorFramesOf(JS_ERROR_CASES.safariNative)).toBe(
      'map@[native code]\nglobal code@index.js'
    );
    expect(fingerprintOf('safariNative')).not.toBe(fingerprintOf('chromeNative'));
  });

  it('keeps a private method, and drops the query of a development server', () => {
    expect(jsErrorFramesOf(JS_ERROR_CASES.viteDevelopment)).toBe(
      'Foo.#validate@payee.tsx\nrender@@scope_pkg.js'
    );
    expect(fingerprintOf('viteDevelopmentLater')).toBe(fingerprintOf('viteDevelopment'));
  });

  it('groups an error without frames by its message, numbers aside', () => {
    expect(fingerprintOf('messageOnlyStack5')).toBe(fingerprintOf('messageOnlyStack7'));
    expect(fingerprintOf('noStacktrace5')).toBe(fingerprintOf('noStacktrace7'));
    expect(fingerprintOf('messageOnlyStack5')).toBe(fingerprintOf('noStacktrace5'));
    expect(jsErrorFramesOf(JS_ERROR_CASES.noStacktrace5)).toBe('Request # timed out');
    expect(fingerprintOf('noStacktraceOtherMessage')).not.toBe(fingerprintOf('noStacktrace5'));
  });

  it('groups an empty stack trace with a missing one', () => {
    expect(fingerprintOf('emptyStacktrace')).toBe(fingerprintOf('noStacktraceOtherMessage'));
  });

  it('groups an error with nothing but its type by the type', () => {
    expect(jsErrorFramesOf(JS_ERROR_CASES.typeOnly)).toBe('');
  });

  it('builds the ES|QL of the fingerprint from the same rules', () => {
    const { query } = esql`ROW a = 1 | EVAL fingerprint = ${jsErrorFingerprint()}`.toRequest();
    expect(query).toContain('SHA256(CONCAT(COALESCE(`exception.type`, ""), "|", CASE(');
    expect(query).toContain('REPLACE(`exception.stacktrace`');
  });
});
