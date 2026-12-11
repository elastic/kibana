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
      ['submitTransfer@index.js', 'onClick@vendor.chunk.js', '@index.js'].join('\n')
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

    // Chrome and Firefox name the same functions after the rules read them. Safari leaves out the
    // frame of a function that tail-calls, which no rule can bring back.
    it('groups the bug of Chromium and Firefox, and not WebKit', () => {
      const [chromium, firefox, webkit] = (['chromium', 'firefox', 'webkit'] as const).map(
        (engine) => fingerprintOfStack(BROWSER_STACKS[engine].buildA)
      );
      expect(firefox).toBe(chromium);
      expect(webkit).not.toBe(chromium);
    });
  });

  it('splits another caller and another type', () => {
    expect(fingerprintOf('chromeOtherCaller')).not.toBe(fingerprintOf('chromeBuildA'));
    expect(fingerprintOf('chromeOtherType')).not.toBe(fingerprintOf('chromeBuildA'));
  });

  it('reads a Safari frame as Firefox does, and leaves a native function out as Chrome does', () => {
    expect(jsErrorFramesOf(JS_ERROR_CASES.safariNative)).toBe('@index.js');
    expect(fingerprintOf('safariNative')).toBe(fingerprintOf('chromeNative'));
  });

  it('groups the functions of one bug whichever way an engine names them', () => {
    expect(jsErrorFramesOf(JS_ERROR_CASES.chromeMethods)).toBe(
      'price@index.js\n@index.js\nCart@index.js\nsubmit@index.js'
    );
    expect(fingerprintOf('firefoxMethods')).toBe(fingerprintOf('chromeMethods'));
  });

  it('leaves out what awaited or scheduled the failing code', () => {
    expect(jsErrorFramesOf(JS_ERROR_CASES.chromeAsyncCallers)).toBe('parse@index.js');
    expect(fingerprintOf('firefoxAsyncCallers')).toBe(fingerprintOf('chromeAsyncCallers'));
  });

  it('reads a recursion as one frame, and only the first frames of a stack', () => {
    expect(jsErrorFramesOf(JS_ERROR_CASES.chromeRecursion)).toBe('walk@index.js');
    expect(fingerprintOf('chromeShallowRecursion')).toBe(fingerprintOf('chromeRecursion'));
    expect(fingerprintOf('chromeDeepOtherCallers')).toBe(fingerprintOf('chromeDeepCallers'));
  });

  it('leaves out the frames of a browser extension, unless the stack has nothing else', () => {
    expect(fingerprintOf('extensionFrame')).toBe(fingerprintOf('noExtensionFrame'));
    expect(jsErrorFramesOf(JS_ERROR_CASES.extensionOnly)).toBe(
      'changeZoom@Main.js\nresetZoom@Main.js'
    );
  });

  it("keeps a minifier's names, which tell the functions of one bundle apart", () => {
    expect(jsErrorFramesOf(JS_ERROR_CASES.minifiedBuildA)).toBe(
      'Zo@main.chunk.js\nuseMemo@main.chunk.js\nBp@main.chunk.js'
    );
    expect(fingerprintOf('minifiedOtherBug')).not.toBe(fingerprintOf('minifiedBuildA'));
    // Until source maps bring the real names back, another build is another group.
    expect(fingerprintOf('minifiedBuildB')).not.toBe(fingerprintOf('minifiedBuildA'));
  });

  it('reads anonymous frames of one file as different functions, not a recursion', () => {
    expect(jsErrorFramesOf(JS_ERROR_CASES.anonymousFrames)).toBe(
      '@main.chunk.js\n@main.chunk.js\n@main.chunk.js'
    );
    expect(fingerprintOf('anonymousFrame')).not.toBe(fingerprintOf('anonymousFrames'));
  });

  it('reads the page of an inline script as no file, whichever route it is', () => {
    expect(jsErrorFramesOf(JS_ERROR_CASES.inlineScriptPayees)).toBe('loadChunk@\n@main.chunk.js');
    expect(fingerprintOf('inlineScriptHome')).toBe(fingerprintOf('inlineScriptPayees'));
  });

  it('keeps a private method, and drops the query of a development server', () => {
    expect(jsErrorFramesOf(JS_ERROR_CASES.viteDevelopment)).toBe(
      '#validate@payee.tsx\nrender@@scope_pkg.js'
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

  it.each([
    ['uuid', 'uuidMessage', 'uuidMessageOther', 'Order <uuid> not found'],
    ['URL', 'urlMessage', 'urlMessageOther', 'Failed to fetch <url>'],
    ['hex id', 'hexMessage', 'hexMessageOther', 'Request <hex> failed'],
    [
      'quoted name',
      'quotedMessage',
      'quotedMessageOther',
      "Cannot read properties of undefined (reading '*')",
    ],
    ['e-mail address', 'emailMessage', 'emailMessageOther', 'No account for <email>'],
    ['first line', 'multilineMessage', 'multilineMessageOther', 'Payee # not found'],
  ] as const)('groups messages without a stack by what is not a %s', (_, one, other, frames) => {
    expect(jsErrorFramesOf(JS_ERROR_CASES[one])).toBe(frames);
    expect(fingerprintOf(one)).toBe(fingerprintOf(other));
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
