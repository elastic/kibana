/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import {
  BROWSER_NOISE_FRAMES_RULE,
  CRASH_FRAME_RULES,
  crashFrameRuleFlags,
} from './mobile/crash_fingerprint';
import { applyRules } from './mobile/crash_fingerprint.test_helpers';

export interface JsErrorFields {
  type?: string;
  message?: string;
  stacktrace?: string;
}

/** The app's frames of a stack, or every frame of one with nothing else, as `jsErrorStackFrames`. */
const browserStackFramesOf = (stacktrace: string): string => {
  const appFrames = applyRules(stacktrace, 'browserStack');
  if (appFrames !== '') {
    return appFrames;
  }
  return CRASH_FRAME_RULES.browserStack
    .filter((rule) => rule !== BROWSER_NOISE_FRAMES_RULE)
    .reduce(
      (text: string, rule) =>
        text.replace(new RegExp(rule.pattern, `g${crashFrameRuleFlags(rule)}`), rule.replacement),
      stacktrace
    );
};

/** The frames `jsErrorFrames` computes in ES|QL, computed in JavaScript from the same rules. */
export const jsErrorFramesOf = ({ message, stacktrace }: JsErrorFields): string => {
  const stackFrames = stacktrace === undefined ? '' : browserStackFramesOf(stacktrace);
  if (stackFrames !== '') {
    return stackFrames;
  }
  return message === undefined ? '' : applyRules(message, 'browserMessage');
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
  // The engines name one function differently: Chrome qualifies a method, Firefox names an
  // anonymous callback after its caller, and Safari writes top-level code as `global code`
  chromeMethods: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      '    at Cart.price (https://shop.example.com/assets/index-DiwrgTda.js:3:35)',
      '    at https://shop.example.com/assets/index-DiwrgTda.js:2:50',
      '    at Array.map (<anonymous>)',
      '    at new Cart (https://shop.example.com/assets/index-DiwrgTda.js:7:40)',
      '    at Object.submit [as send] (https://shop.example.com/assets/index-DiwrgTda.js:9:45)',
    ].join('\n')
  ),
  firefoxMethods: error(
    [
      'price@https://shop.example.com/assets/index-Zq81xKpL.js:3:17',
      'total/<@https://shop.example.com/assets/index-Zq81xKpL.js:2:50',
      'Cart@https://shop.example.com/assets/index-Zq81xKpL.js:7:40',
      'submit@https://shop.example.com/assets/index-Zq81xKpL.js:9:45',
      '',
    ].join('\n'),
    TYPE_ERROR,
    ''
  ),
  // What awaited the failing code is not what the bug has in common, and Chrome and Firefox keep
  // different numbers of it
  chromeAsyncCallers: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      '    at parse (https://shop.example.com/assets/index-DiwrgTda.js:1:1)',
      '    at async fetchUser (https://shop.example.com/assets/index-DiwrgTda.js:2:2)',
      '    at async loadPayees (https://shop.example.com/assets/index-DiwrgTda.js:3:3)',
    ].join('\n')
  ),
  firefoxAsyncCallers: error(
    [
      'parse@https://shop.example.com/assets/index-DiwrgTda.js:1:1',
      'async*fetchUser@https://shop.example.com/assets/index-DiwrgTda.js:2:2',
      'promise callback*render@https://shop.example.com/assets/index-DiwrgTda.js:4:4',
      'EventHandlerNonNull*@https://shop.example.com/assets/index-DiwrgTda.js:5:5',
    ].join('\n')
  ),
  // A recursion is one frame, however deep it goes (an engine stops it at its limit); and only the
  // first frames count
  chromeRecursion: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      ...Array.from(
        { length: 10 },
        (_, index) => `    at walk (https://shop.example.com/assets/index-DiwrgTda.js:1:${index})`
      ),
    ].join('\n')
  ),
  chromeShallowRecursion: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      ...Array.from(
        { length: 3 },
        (_, index) => `    at walk (https://shop.example.com/assets/index-DiwrgTda.js:1:${index})`
      ),
    ].join('\n')
  ),
  chromeDeepCallers: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      ...['parse', 'validate', 'save', 'submit', 'render', 'mount', 'route', 'boot'].map(
        (name) => `    at ${name} (https://shop.example.com/assets/index-DiwrgTda.js:1:1)`
      ),
    ].join('\n')
  ),
  chromeDeepOtherCallers: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      ...['parse', 'validate', 'save', 'submit', 'render', 'mount', 'listen', 'start'].map(
        (name) => `    at ${name} (https://shop.example.com/assets/index-DiwrgTda.js:1:1)`
      ),
    ].join('\n')
  ),
  // A browser extension's frame is not the app's, wherever it wraps it
  extensionFrame: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      '    at submitTransfer (https://shop.example.com/assets/index-DiwrgTda.js:1:48213)',
      '    at wrapped (chrome-extension://abcdefghijklmnopabcdefghijklmnop/content.js:5:5)',
      '    at onClick (https://shop.example.com/assets/vendor.3f9a1c2e.chunk.js:1:20117)',
      '    at https://shop.example.com/assets/index-DiwrgTda.js:1:48313',
    ].join('\n')
  ),
  noExtensionFrame: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      '    at submitTransfer (https://shop.example.com/assets/index-DiwrgTda.js:1:48213)',
      '    at onClick (https://shop.example.com/assets/vendor.3f9a1c2e.chunk.js:1:20117)',
      '    at https://shop.example.com/assets/index-DiwrgTda.js:1:48313',
    ].join('\n')
  ),
  // A stack of nothing but an extension's frames keeps them, not to be grouped on its message
  extensionOnly: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      '    at changeZoom (chrome-extension://lfhnabdpfnjkcfcjdfgdfpmcoccemmpi/Main.js:161:25)',
      '    at HTMLDivElement.resetZoom (chrome-extension://lfhnabdpfnjkcfcjdfgdfpmcoccemmpi/Main.js:402:2)',
    ].join('\n')
  ),
  // A minifier names a function anew in each build, and its names are all that tells the functions
  // of one bundle apart
  minifiedBuildA: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      '    at Zo (https://shop.example.com/static/js/main.921d77df.chunk.js:2:5939948)',
      '    at Object.useMemo (https://shop.example.com/static/js/main.921d77df.chunk.js:2:3026091)',
      '    at Bp (https://shop.example.com/static/js/main.921d77df.chunk.js:2:2806895)',
    ].join('\n')
  ),
  minifiedBuildB: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      '    at Zo (https://shop.example.com/static/js/main.f99137cd.chunk.js:2:5910334)',
      '    at Object.useMemo (https://shop.example.com/static/js/main.f99137cd.chunk.js:2:3024551)',
      '    at Lp (https://shop.example.com/static/js/main.f99137cd.chunk.js:2:2871008)',
    ].join('\n')
  ),
  minifiedOtherBug: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      '    at Qr (https://shop.example.com/static/js/main.921d77df.chunk.js:2:1200)',
      '    at Object.useMemo (https://shop.example.com/static/js/main.921d77df.chunk.js:2:3026091)',
      '    at Ws (https://shop.example.com/static/js/main.921d77df.chunk.js:2:900)',
    ].join('\n')
  ),
  // Anonymous frames of one file are not a recursion: they may be different functions
  anonymousFrames: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      '    at https://shop.example.com/static/js/main.921d77df.chunk.js:2:100',
      '    at https://shop.example.com/static/js/main.921d77df.chunk.js:2:200',
      '    at https://shop.example.com/static/js/main.921d77df.chunk.js:2:300',
    ].join('\n')
  ),
  anonymousFrame: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      '    at https://shop.example.com/static/js/main.921d77df.chunk.js:2:100',
    ].join('\n')
  ),
  // An inline script's frame has the page's URL, whose route varies, instead of a file
  inlineScriptPayees: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      '    at loadChunk (https://shop.example.com/payees:1:5124)',
      '    at https://shop.example.com/static/js/main.921d77df.chunk.js:2:5939948',
    ].join('\n')
  ),
  inlineScriptHome: error(
    [
      `${TYPE_ERROR}: ${MESSAGE}`,
      '    at loadChunk (https://shop.example.com/:1:5124)',
      '    at https://shop.example.com/static/js/main.921d77df.chunk.js:2:5939948',
    ].join('\n')
  ),
  // What varies from one failure to the next in a message without a stack
  uuidMessage: {
    type: TYPE_ERROR,
    message: 'Order 3f2b8c1a-9d4e-4a7b-8c11-2e5f6a7b8c9d not found',
  },
  uuidMessageOther: {
    type: TYPE_ERROR,
    message: 'Order 9a1b2c3d-1e2f-4b3c-9d4e-5f6a7b8c9d0e not found',
  },
  urlMessage: {
    type: TYPE_ERROR,
    message: 'Failed to fetch https://api.shop.example.com/v1/users/42?token=abc',
  },
  urlMessageOther: {
    type: TYPE_ERROR,
    message: 'Failed to fetch https://api.shop.example.com/v2/users/7?token=def',
  },
  hexMessage: { type: TYPE_ERROR, message: 'Request abcdef12 failed' },
  hexMessageOther: { type: TYPE_ERROR, message: 'Request 0x1f3b failed' },
  quotedMessage: {
    type: TYPE_ERROR,
    message: "Cannot read properties of undefined (reading 'iban')",
  },
  quotedMessageOther: {
    type: TYPE_ERROR,
    message: "Cannot read properties of undefined (reading 'bic')",
  },
  emailMessage: { type: TYPE_ERROR, message: 'No account for jane.doe+test@example.co.uk' },
  emailMessageOther: { type: TYPE_ERROR, message: 'No account for sam@example.com' },
  // The first line only, without the Uncaught of a console
  multilineMessage: {
    type: TYPE_ERROR,
    message: 'Uncaught (in promise) Payee 5 not found\n    at handler',
  },
  multilineMessageOther: { type: TYPE_ERROR, message: 'Payee 9 not found\nsomething else' },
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
  chromeBuildA: 'f19b4db68b7b40f5578a948290577ff6da1871ca1832217f77eaea53cb0f3ffa',
  chromeBuildB: 'f19b4db68b7b40f5578a948290577ff6da1871ca1832217f77eaea53cb0f3ffa',
  firefoxBuildA: 'f19b4db68b7b40f5578a948290577ff6da1871ca1832217f77eaea53cb0f3ffa',
  firefoxBuildB: 'f19b4db68b7b40f5578a948290577ff6da1871ca1832217f77eaea53cb0f3ffa',
  firefoxTrailingNewline: 'f19b4db68b7b40f5578a948290577ff6da1871ca1832217f77eaea53cb0f3ffa',
  chromeOtherCaller: 'c84a1a04244ce032f89bc44c49107d3eae84a8dc83664d8968521eefb20634d0',
  chromeOtherType: '596e20318bc84936ad1e4eda9a72cf4047291616b01c08a6d26e7e8d25aa869d',
  chromeOtherMessage: 'f19b4db68b7b40f5578a948290577ff6da1871ca1832217f77eaea53cb0f3ffa',
  safariNative: '07fad1f0dddc5758b38ba378b78b5b41d30c1d7f6932c268d32fa691ac7eed8f',
  chromeNative: '07fad1f0dddc5758b38ba378b78b5b41d30c1d7f6932c268d32fa691ac7eed8f',
  viteDevelopment: 'ebd9d74a9672729d2cb147da135d22b8f3343fc728811ed7e8d7f0c4c0b0d0ca',
  viteDevelopmentLater: 'ebd9d74a9672729d2cb147da135d22b8f3343fc728811ed7e8d7f0c4c0b0d0ca',
  chromeMethods: '57ad9936a67cfed67f03ee97a224d4ed03d638bd6399f1a82db8d26e945928d3',
  firefoxMethods: '57ad9936a67cfed67f03ee97a224d4ed03d638bd6399f1a82db8d26e945928d3',
  chromeAsyncCallers: '5a7a46bd781db93f7291b2cd1f193e1f29d85453e261f958e0184e548f5156b9',
  firefoxAsyncCallers: '5a7a46bd781db93f7291b2cd1f193e1f29d85453e261f958e0184e548f5156b9',
  chromeRecursion: 'a82f6145a5ac01d9acdbd8151662939f2ca2bbd50ad5cb310ab14e5ea2f55617',
  chromeShallowRecursion: 'a82f6145a5ac01d9acdbd8151662939f2ca2bbd50ad5cb310ab14e5ea2f55617',
  chromeDeepCallers: 'bca9e594864694303f3e8bfa54557593c44bef22fbd565e4bab28675b05baf1b',
  chromeDeepOtherCallers: 'bca9e594864694303f3e8bfa54557593c44bef22fbd565e4bab28675b05baf1b',
  extensionFrame: 'f19b4db68b7b40f5578a948290577ff6da1871ca1832217f77eaea53cb0f3ffa',
  noExtensionFrame: 'f19b4db68b7b40f5578a948290577ff6da1871ca1832217f77eaea53cb0f3ffa',
  extensionOnly: 'ea433998736294916e69756c9a9c858693f8287a783295236d649f7e42a8c544',
  minifiedBuildA: '1d00f597730e85e19431810eae8636ca2fe69d514897231a4d7a599582797a39',
  minifiedBuildB: '92ef2393641327852cdc81fcdcba8120d62ca51a35bc16f22e793632ff8c9979',
  minifiedOtherBug: '21ff72fdb4538757f850f5719c8fc2eb418442bb1b8513f9fd3c64a9f893ac75',
  anonymousFrames: 'fb8e39b494414a6f05f28f0287c63247f1f135c1f2307d11820c08c0d8698cf5',
  anonymousFrame: '3ade446c56aeeb3f8c2210447c544f964450b89f612bc839c8d8d175ed0702a5',
  inlineScriptPayees: 'cbff3125e28391d135e00bd2e07d366a686d2c6bc8c40be50787e12a637777cc',
  inlineScriptHome: 'cbff3125e28391d135e00bd2e07d366a686d2c6bc8c40be50787e12a637777cc',
  uuidMessage: 'da4537860ca0d88f2f874288fbafb688791a890df96813ca5bc9f383b1b829dd',
  uuidMessageOther: 'da4537860ca0d88f2f874288fbafb688791a890df96813ca5bc9f383b1b829dd',
  urlMessage: 'b4147a2d13da5aa511f2ff3b95318642d52136aef045625f09fe204950e3c937',
  urlMessageOther: 'b4147a2d13da5aa511f2ff3b95318642d52136aef045625f09fe204950e3c937',
  hexMessage: '3f3a17d385285e3f2b0f2954c5e78ade22750b35aaa8fb1918f5a8c077fa7b98',
  hexMessageOther: '3f3a17d385285e3f2b0f2954c5e78ade22750b35aaa8fb1918f5a8c077fa7b98',
  quotedMessage: '60d49f4129fedd375eb3aec1278fa01c27e60bed7dc24711f70557a7e731a58a',
  quotedMessageOther: '60d49f4129fedd375eb3aec1278fa01c27e60bed7dc24711f70557a7e731a58a',
  emailMessage: '734865ee1e26e163948b0c1ef3d768c1f1bd510f6f66d5a8660f89e3e401a887',
  emailMessageOther: '734865ee1e26e163948b0c1ef3d768c1f1bd510f6f66d5a8660f89e3e401a887',
  multilineMessage: 'b1376e9abf79bfe8c8503683e888f839151f6cd5322badbe7329f5a78d969b73',
  multilineMessageOther: 'b1376e9abf79bfe8c8503683e888f839151f6cd5322badbe7329f5a78d969b73',
  messageOnlyStack5: '1341ded804c49e060031f6844b7aaffcbd8317464320bd4cfce7c0636f30df5b',
  messageOnlyStack7: '1341ded804c49e060031f6844b7aaffcbd8317464320bd4cfce7c0636f30df5b',
  noStacktrace5: '1341ded804c49e060031f6844b7aaffcbd8317464320bd4cfce7c0636f30df5b',
  noStacktrace7: '1341ded804c49e060031f6844b7aaffcbd8317464320bd4cfce7c0636f30df5b',
  noStacktraceOtherMessage: 'a3bff03f8897c7650c1fcb29133410a3a73dbafc28f7e4d1b25d28353c6e86e2',
  emptyStacktrace: 'a3bff03f8897c7650c1fcb29133410a3a73dbafc28f7e4d1b25d28353c6e86e2',
  typeOnly: '3f502e923ffbe2dc25e1e666dae5b96c82ac38170cfb6019cda682cdcc339906',
};
