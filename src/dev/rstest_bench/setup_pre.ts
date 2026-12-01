/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Rstest benchmark: Jest behaviours Rstest lacks, installed before @kbn/jest's own setup files.
import { expect, rs } from '@rstest/core';

type SnapshotValue = object | string | number | boolean | bigint | symbol | null | undefined;
interface SnapshotAssertion {
  _obj: SnapshotValue;
  __flags: {
    promise?: string;
    negate?: boolean;
    'vitest-test'?: { name: string; parentNames?: string[] };
  };
}
type SnapshotMatcher = (this: SnapshotAssertion, ...args: SnapshotValue[]) => SnapshotValue;

const throwSnapshotCompat = Symbol.for('kbn.rstest.throwSnapshotCompat');
const Assertion = Object.getPrototypeOf(expect(null)).constructor as {
  [throwSnapshotCompat]?: boolean;
  overwriteMethod: (name: string, wrap: (original: SnapshotMatcher) => SnapshotMatcher) => void;
};
// Rstest reuses Chai's constructor across VM files and resets assertion state without reinstalling matchers.
if (!Assertion[throwSnapshotCompat]) {
  for (const matcher of ['toThrowErrorMatchingSnapshot', 'toThrowErrorMatchingInlineSnapshot']) {
    // Rstest recognizes this wrapper name to preserve inline snapshot locations while matching Jest's thrown messages.
    Assertion.overwriteMethod(
      matcher,
      (original) =>
        ({
          ['__INLINE_SNAPSHOT_OFFSET_2__'](this: SnapshotAssertion, ...args: SnapshotValue[]) {
            const received = this._obj;
            const { promise, negate } = this.__flags;
            if (!promise && typeof received !== 'function') {
              throw new Error('Received value must be a function');
            }
            if (negate) throw new Error(`${matcher} cannot be used with "not"`);
            if (
              matcher === 'toThrowErrorMatchingInlineSnapshot' &&
              args[0] !== undefined &&
              typeof args[0] !== 'string'
            ) {
              throw new Error('Inline snapshot must be a string');
            }
            let error: SnapshotValue;
            if (promise) error = received;
            else {
              try {
                (received as () => SnapshotValue)();
              } catch (caught) {
                error = caught as SnapshotValue;
              }
            }
            if (error === undefined) throw new Error('Received function did not throw');
            const message = (error as { message?: SnapshotValue }).message;
            this._obj = () => {
              throw message;
            };
            return original.apply(this, args);
          },
        })['__INLINE_SNAPSHOT_OFFSET_2__']
    );
  }
  if (process.env.KBN_RSTEST_JEST_COMPAT === '1') {
    for (const matcher of ['matchSnapshot', 'toMatchSnapshot', 'toThrowErrorMatchingSnapshot']) {
      Assertion.overwriteMethod(
        matcher,
        (original) =>
          function (...args) {
            const task = this.__flags['vitest-test'];
            if (!task) return original.apply(this, args);
            const hintIndex =
              matcher === 'toThrowErrorMatchingSnapshot' || typeof args[0] === 'string' ? 0 : 1;
            const hint = args[hintIndex];
            this.__flags['vitest-test'] = {
              ...task,
              parentNames: [],
              name:
                [...(task.parentNames ?? []), task.name].filter(Boolean).join(' ') +
                (typeof hint === 'string' && hint ? `: ${hint}` : ''),
            };
            if (typeof hint === 'string') args[hintIndex] = undefined;
            try {
              return original.apply(this, args);
            } finally {
              this.__flags['vitest-test'] = task;
            }
          }
      );
    }
  }
  Object.defineProperty(Assertion, throwSnapshotCompat, { value: true });
}

// A DOM, not just a `window` global: VM pools may define `window` in the node environment too.
const isJsdom = typeof window !== 'undefined' && typeof window.document !== 'undefined';

// Anything still reaching the `jest` global (helpers in node_modules, `jest.Mock` at runtime) gets `rs`;
// jest_mock_shim.cjs reads `rs` from the global.
Object.assign(globalThis, { jest: rs, rs });

// jsdom globals as jest-environment-jsdom has them, so @kbn/jest's polyfills.jsdom.js installs its own:
// - Rstest defines `matchMedia` as an own global that reads `undefined`; the polyfill only installs
//   when the key is absent.
// - Node's TextEncoder/fetch family stay on Rstest's global; their results come from another realm
//   (`instanceof Uint8Array` fails) and `Response` doesn't accept jsdom's `Blob`.
// - Jest's jsdom has no `crypto.subtle`; code that feature-detects it takes the sync path there.
if (isJsdom) {
  const global = globalThis as Record<string, unknown>;
  if (Object.hasOwn(global, 'matchMedia') && global.matchMedia === undefined)
    delete global.matchMedia;
  for (const key of ['TextEncoder', 'TextDecoder', 'fetch', 'Response', 'Request', 'Headers']) {
    delete global[key];
  }
  const { crypto } = globalThis;
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: {
      getRandomValues: crypto.getRandomValues.bind(crypto),
      // A VM pool's context may not have it.
      ...(crypto.randomUUID ? { randomUUID: crypto.randomUUID.bind(crypto) } : {}),
    },
  });
}

// Rstest's own source-map support sorts with the global `Math.random`; a test that mocks it
// (`jest.spyOn(Math, 'random').mockReturnValue(0)`) made stack formatting recurse until it overflowed.
// Jest's runner lives in another realm. Use the real `Math.random` while formatting stacks.
const realRandom = Math.random;
const prepareStackTrace = Error.prepareStackTrace;
const stackTraceCompat = Symbol.for('kbn.rstest.stackTraceCompat');
if (prepareStackTrace && !Object.hasOwn(prepareStackTrace, stackTraceCompat)) {
  Error.prepareStackTrace = function (error, frames) {
    const current = Math.random;
    Math.random = realRandom;
    try {
      return prepareStackTrace.call(this, error, frames);
    } finally {
      Math.random = current;
    }
  };
  Object.defineProperty(Error.prepareStackTrace, stackTraceCompat, { value: true });
}

// Jest's fake-timer options, mapped to the @sinonjs/fake-timers config Rstest takes. Never fake
// `nextTick`/`queueMicrotask`: Rstest's runner shares the test's realm (Jest's sandbox doesn't), so
// faking them freezes the runner (seen with `doNotFake: [timers...]` in workflows_management).
const FAKEABLE = [
  'setTimeout',
  'clearTimeout',
  'setImmediate',
  'clearImmediate',
  'setInterval',
  'clearInterval',
  'Date',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'requestIdleCallback',
  'cancelIdleCallback',
  'hrtime',
  'performance',
];
type FakeTimerOptions = Record<string, unknown> | undefined;
const rsCompat = Symbol.for('kbn.rstest.apiCompat');
const installRsCompat = !Object.hasOwn(rs, rsCompat);
if (installRsCompat) {
  const fakeTimers = rs.useFakeTimers.bind(rs);
  Object.assign(rs, {
    useFakeTimers: (options?: FakeTimerOptions) => {
      if (!options) return fakeTimers();
      const { doNotFake, advanceTimers, timerLimit, legacyFakeTimers, ...rest } = options;
      const config: Record<string, unknown> = { ...rest };
      if (Array.isArray(doNotFake))
        config.toFake = FAKEABLE.filter((api) => !doNotFake.includes(api));
      if (advanceTimers) {
        config.shouldAdvanceTime = true;
        if (typeof advanceTimers === 'number') config.advanceTimeDelta = advanceTimers;
      }
      if (typeof timerLimit === 'number') config.loopLimit = timerLimit;
      return fakeTimers(config);
    },
  });
}

// Jest prints `[MockFunction]` unless `mockName()` was called; Rstest names mocks `rstest.fn()` or after
// the implementation/spied method. Record explicit names and print the way jest-snapshot does.
const explicitNamesKey = Symbol.for('kbn.rstest.explicitMockNames');
const snapshotExpect = expect as typeof expect & {
  [explicitNamesKey]?: WeakMap<object, string>;
};
const installExpectCompat = !Object.hasOwn(snapshotExpect, explicitNamesKey);
const explicitNames = snapshotExpect[explicitNamesKey] ?? new WeakMap<object, string>();
if (installExpectCompat) {
  Object.defineProperty(snapshotExpect, explicitNamesKey, {
    value: explicitNames,
    configurable: true,
  });
}
if (installRsCompat) {
  const recordNames = <T extends (...args: never[]) => unknown>(create: T): T =>
    ((...args: Parameters<T>) => {
      const mock = create(...args) as unknown as { mockName: (name: string) => unknown };
      const mockName = mock.mockName.bind(mock);
      mock.mockName = (name: string) => {
        snapshotExpect[explicitNamesKey]?.set(mock, name);
        return mockName(name);
      };
      return mock;
    }) as T;
  Object.assign(rs, { fn: recordNames(rs.fn.bind(rs)), spyOn: recordNames(rs.spyOn.bind(rs)) });
}
if (installExpectCompat)
  expect.addSnapshotSerializer({
    test: (value: unknown) => typeof value === 'function' && rs.isMockFunction(value),
    serialize: (value, config, indentation, depth, refs, printer) => {
      const mock = value as { mock: { calls: unknown[]; results: unknown[] } };
      const name = explicitNames.get(value as object);
      const nameString = name === undefined ? '' : ` ${name}`;
      if (mock.mock.calls.length === 0) return `[MockFunction${nameString}]`;
      const next = indentation + config.indent;
      return (
        `[MockFunction${nameString}] {${config.spacingOuter}${next}"calls": ${printer(
          mock.mock.calls,
          config,
          next,
          depth,
          refs
        )}` +
        `${config.min ? ', ' : ','}${config.spacingOuter}${next}"results": ${printer(
          mock.mock.results,
          config,
          next,
          depth,
          refs
        )}` +
        `${config.min ? '' : ','}${config.spacingOuter}${indentation}}`
      );
    },
  });

// Hooks and tests, as Jest runs them:
// - a hook's return value is ignored unless it's a promise; Rstest calls a returned function as cleanup,
//   so `beforeAll(() => jest.spyOn(...))` / `beforeEach(() => jest.clearAllMocks())` break;
// - a `done` callback argument works (Rstest rejects it).
type Fn = (...args: unknown[]) => unknown;
const withDone = (fn: Fn): Fn => {
  if (typeof fn !== 'function') return fn;
  if (fn.length === 0) {
    return function (this: unknown, ...args: unknown[]) {
      const result = fn.apply(this, args) as { then?: unknown } | undefined;
      return result && typeof result.then === 'function' ? result : undefined;
    };
  }
  return function (this: unknown) {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const fail = (error?: unknown) =>
      reject(error instanceof Error ? error : new Error(String(error)));
    const done = Object.assign((error?: unknown) => (error ? fail(error) : resolve()), { fail });
    try {
      fn.call(this, done);
    } catch (error) {
      reject(error);
    }
    return promise;
  };
};
const globals = globalThis as unknown as Record<string, Fn & Record<string, Fn>>;
for (const name of ['beforeEach', 'afterEach', 'beforeAll', 'afterAll']) {
  const hook = globals[name];
  globals[name] = ((fn: Fn, timeout?: number) => hook(withDone(fn), timeout)) as Fn &
    Record<string, Fn>;
}
for (const name of ['it', 'test']) {
  const original = globals[name];
  const wrap =
    (register: Fn): Fn =>
    (title, fn, ...rest) =>
      register(title, withDone(fn as Fn), ...rest);
  const wrapped = Object.assign(wrap(original), original);
  for (const variant of ['only', 'skip', 'concurrent']) {
    if (typeof original[variant] === 'function')
      wrapped[variant] = Object.assign(wrap(original[variant]), original[variant]);
  }
  globals[name] = wrapped as Fn & Record<string, Fn>;
}

// Jasmine-style aliases Jest still provides.
Object.assign(globalThis, {
  xit: globals.it.skip,
  xtest: globals.test.skip,
  xdescribe: globals.describe.skip,
  fit: globals.it.only,
  fdescribe: globals.describe.only,
});

// Jest warns and does nothing when a timer-advancing API is called without fake timers; Rstest throws.
const timerApis = [
  'advanceTimersByTime',
  'advanceTimersByTimeAsync',
  'advanceTimersToNextTimer',
  'advanceTimersToNextTimerAsync',
  'runAllTimers',
  'runAllTimersAsync',
  'runOnlyPendingTimers',
  'runOnlyPendingTimersAsync',
  'runAllTicks',
] as const;
const timers = rs as unknown as Record<string, Fn>;
if (installRsCompat) {
  for (const api of timerApis) {
    const original = timers[api];
    if (typeof original !== 'function') continue;
    timers[api] = (...args) => (rs.isFakeTimers() ? original.apply(rs, args) : rs);
  }
  Object.defineProperty(rs, rsCompat, { value: true });
}

// Jest's `toEqual` compares Errors by message only and treats any two AbortSignals as equal.
if (installExpectCompat)
  expect.addEqualityTesters([
    (a: unknown, b: unknown) =>
      a instanceof Error && b instanceof Error ? a.message === b.message : undefined,
    (a: unknown, b: unknown) =>
      typeof AbortSignal !== 'undefined' && a instanceof AbortSignal && b instanceof AbortSignal
        ? true
        : undefined,
  ]);
