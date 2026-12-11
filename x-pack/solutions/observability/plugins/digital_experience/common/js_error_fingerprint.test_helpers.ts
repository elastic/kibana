/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { applyRules } from './mobile/crash_fingerprint.test_helpers';

export interface JsErrorFields {
  type?: string;
  message?: string;
  stacktrace?: string;
}

/** The frames `jsErrorFrames` computes in ES|QL, computed in JavaScript from the same rules. */
export const jsErrorFramesOf = ({ message, stacktrace }: JsErrorFields): string => {
  const stackFrames = stacktrace === undefined ? '' : applyRules(stacktrace, 'browserStack');
  if (stackFrames !== '') {
    return stackFrames;
  }
  return message === undefined ? '' : applyRules(message, 'javascript');
};

/** The fingerprint `jsErrorFingerprint` computes in ES|QL, computed in JavaScript. */
export const jsErrorFingerprintOf = (error: JsErrorFields): string =>
  createHash('sha256')
    .update(`${error.type ?? ''}|${jsErrorFramesOf(error)}`)
    .digest('hex');

const TYPE_ERROR = 'TypeError';
const MESSAGE = "Cannot read properties of undefined (reading 'iban')";

/** A Chrome stack: the message, then the frames, as a build of `hash` and `version` writes them. */
const chromeStack = ({
  hash,
  vendorHash,
  version,
  column,
  caller = 'submitTransfer',
}: {
  hash: string;
  vendorHash: string;
  version: string;
  column: number;
  caller?: string;
}): string =>
  [
    `${TYPE_ERROR}: ${MESSAGE}`,
    `    at ${caller} (https://shop.example.com/assets/index-${hash}.js:1:${column})`,
    `    at onClick (https://shop.example.com/assets/vendor.${vendorHash}.chunk.js?v=${version}:1:20117)`,
    `    at https://shop.example.com/assets/index-${hash}.js:1:${column + 100}`,
    `    at async loadPayees (https://cdn.example.com/${version}/app.min.js#main:2:3)`,
  ].join('\n');

/** The same stack as Firefox writes it: no message, and `fn@url` frames. */
const firefoxStack = ({
  hash,
  vendorHash,
  version,
  column,
  caller = 'submitTransfer',
}: {
  hash: string;
  vendorHash: string;
  version: string;
  column: number;
  caller?: string;
}): string =>
  [
    `${caller}@https://shop.example.com/assets/index-${hash}.js:1:${column}`,
    `onClick@https://shop.example.com/assets/vendor.${vendorHash}.chunk.js?v=${version}:1:20117`,
    `@https://shop.example.com/assets/index-${hash}.js:1:${column + 100}`,
    `async*loadPayees@https://cdn.example.com/${version}/app.min.js#main:2:3`,
  ].join('\n');

const BUILD_A = { hash: 'DiwrgTda', vendorHash: '3f9a1c2e', version: '1.4.2', column: 48213 };
const BUILD_B = { hash: 'Zq81xKpL', vendorHash: '9b7d44ee', version: '1.5.0', column: 51877 };

const error = (stacktrace: string, type = TYPE_ERROR, message = MESSAGE): JsErrorFields => ({
  type,
  message,
  stacktrace,
});

/** Errors that must share a fingerprint, or not, in ES|QL and at ingest alike. */
export const JS_ERROR_CASES = {
  chromeBuildA: error(chromeStack(BUILD_A)),
  chromeBuildB: error(chromeStack(BUILD_B)),
  firefoxBuildA: error(firefoxStack(BUILD_A), TYPE_ERROR, ''),
  firefoxBuildB: error(firefoxStack(BUILD_B)),
  // Firefox ends its stack with a newline, which Chrome doesn't
  firefoxTrailingNewline: error(`${firefoxStack(BUILD_A)}\n`),
  chromeOtherCaller: error(chromeStack({ ...BUILD_A, caller: 'loadPayees' })),
  chromeOtherType: error(chromeStack(BUILD_A), 'RangeError'),
  // The message varies with the data of the failure, and Chrome writes it before the frames
  chromeOtherMessage: error(
    chromeStack(BUILD_A),
    TYPE_ERROR,
    "Cannot read properties of null (reading 'bic')"
  ),
  // Safari's frames are Firefox's, and a native function has no file
  safariNative: error(
    ['map@[native code]', 'global code@https://shop.example.com/assets/index-DiwrgTda.js:3:9'].join(
      '\n'
    )
  ),
  chromeNative: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      '    at Array.map (<anonymous>)',
      '    at global code (https://shop.example.com/assets/index-DiwrgTda.js:3:9)',
    ].join('\n')
  ),
  // A development server's frames: a timestamp query, a private method, `@` in a package's path
  viteDevelopment: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      '    at Foo.#validate (http://localhost:5173/src/payee.tsx?t=1760000000000:12:7)',
      '    at render (http://localhost:5173/node_modules/.vite/deps/@scope_pkg.js?v=ab12cd34:1:2)',
    ].join('\n')
  ),
  viteDevelopmentLater: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      '    at Foo.#validate (http://localhost:5173/src/payee.tsx?t=1760000099999:15:7)',
      '    at render (http://localhost:5173/node_modules/.vite/deps/@scope_pkg.js?v=ef56ab78:1:2)',
    ].join('\n')
  ),
  // A stack of only its message has no frames to group on, so the message does, numbers aside
  messageOnlyStack5: error(`${TYPE_ERROR}: Request 5 timed out`, TYPE_ERROR, 'Request 5 timed out'),
  messageOnlyStack7: error(`${TYPE_ERROR}: Request 7 timed out`, TYPE_ERROR, 'Request 7 timed out'),
  noStacktrace5: { type: TYPE_ERROR, message: 'Request 5 timed out' },
  noStacktrace7: { type: TYPE_ERROR, message: 'Request 7 timed out' },
  noStacktraceOtherMessage: { type: TYPE_ERROR, message: 'Payee not found' },
  emptyStacktrace: { type: TYPE_ERROR, message: 'Payee not found', stacktrace: '' },
  typeOnly: { type: TYPE_ERROR },
} satisfies Record<string, JsErrorFields>;

/** The fingerprints ES|QL computes for `JS_ERROR_CASES`, checked against Elasticsearch. */
export const EXPECTED_JS_ERROR_FINGERPRINTS: Record<keyof typeof JS_ERROR_CASES, string> = {
  chromeBuildA: '8924321a030c0340c44004e0a781b3f1a03b6812c68d1ff6f2f8cf65c887a61a',
  chromeBuildB: '8924321a030c0340c44004e0a781b3f1a03b6812c68d1ff6f2f8cf65c887a61a',
  firefoxBuildA: '8924321a030c0340c44004e0a781b3f1a03b6812c68d1ff6f2f8cf65c887a61a',
  firefoxBuildB: '8924321a030c0340c44004e0a781b3f1a03b6812c68d1ff6f2f8cf65c887a61a',
  firefoxTrailingNewline: '8924321a030c0340c44004e0a781b3f1a03b6812c68d1ff6f2f8cf65c887a61a',
  chromeOtherCaller: '83d30a23b24c7bbfc3f95247c7c6e160ea88ae54f7fa35e979bc069cb818fa79',
  chromeOtherType: '9992030b8fdcd05864f6048dc544f6cfe7963cf3a3c7234ac969c9032a8e099b',
  chromeOtherMessage: '8924321a030c0340c44004e0a781b3f1a03b6812c68d1ff6f2f8cf65c887a61a',
  safariNative: '96d406012a700856bdc643d374e4d5046d9a08e3fe99f91cbb6dc383868368ab',
  chromeNative: '2ab6b321de759f940aa4960da564e69d0fe33f8dafac22f31e7df7bff3f11a4e',
  viteDevelopment: '51c9c316b9c028adfe2fd4ce916fb82d54a328b18b4e19eb0b625ad6f65e783c',
  viteDevelopmentLater: '51c9c316b9c028adfe2fd4ce916fb82d54a328b18b4e19eb0b625ad6f65e783c',
  messageOnlyStack5: '1341ded804c49e060031f6844b7aaffcbd8317464320bd4cfce7c0636f30df5b',
  messageOnlyStack7: '1341ded804c49e060031f6844b7aaffcbd8317464320bd4cfce7c0636f30df5b',
  noStacktrace5: '1341ded804c49e060031f6844b7aaffcbd8317464320bd4cfce7c0636f30df5b',
  noStacktrace7: '1341ded804c49e060031f6844b7aaffcbd8317464320bd4cfce7c0636f30df5b',
  noStacktraceOtherMessage: 'a3bff03f8897c7650c1fcb29133410a3a73dbafc28f7e4d1b25d28353c6e86e2',
  emptyStacktrace: 'a3bff03f8897c7650c1fcb29133410a3a73dbafc28f7e4d1b25d28353c6e86e2',
  typeOnly: '3f502e923ffbe2dc25e1e666dae5b96c82ac38170cfb6019cda682cdcc339906',
};
