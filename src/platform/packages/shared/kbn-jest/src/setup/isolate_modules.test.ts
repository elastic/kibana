/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

jest.mock('./fixtures/isolation_mock', () => ({ token: {} }));

interface ModuleValue {
  token: object;
}

const loadValue = (): ModuleValue => require('./fixtures/isolation_value');
const loadMock = (): ModuleValue => jest.requireMock('./fixtures/isolation_mock');
const loadActual = (): ModuleValue => jest.requireActual('./fixtures/isolation_mock');

beforeEach(() => {
  jest.resetModules();
});

test('sync isolation returns the Jest API and ignores callback result', () => {
  expect(jest.isolateModules(() => 17)).toBe(jest);
});

test('async isolation awaits the callback and resolves void', async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let completed = false;
  const result = jest.isolateModulesAsync(async () => {
    await gate;
    completed = true;
  });
  expect(typeof result.then).toBe('function');
  expect(completed).toBe(false);
  release();
  expect(await result).toBeUndefined();
  expect(completed).toBe(true);
});

test('keeps one fresh module context across await and restores outer values', async () => {
  const outer = loadValue();
  let inner: ModuleValue | undefined;
  await jest.isolateModulesAsync(async () => {
    inner = loadValue();
    expect(inner).not.toBe(outer);
    expect(inner.token).not.toBe(outer.token);
    await Promise.resolve();
    expect(loadValue()).toBe(inner);
    expect(loadValue().token).toBe(inner.token);
  });
  expect(loadValue()).toBe(outer);
});

test('restores outer values when the callback throws before awaiting', async () => {
  const outer = loadValue();
  const failure = new Error('callback failed');
  await expect(
    jest.isolateModulesAsync(() => {
      throw failure;
    })
  ).rejects.toBe(failure);
  expect(loadValue()).toBe(outer);
  await expect(jest.isolateModulesAsync(async () => {})).resolves.toBeUndefined();
});

test('restores outer values when an awaited callback rejects', async () => {
  const outer = loadValue();
  const failure = new Error('awaited callback failed');
  await expect(
    jest.isolateModulesAsync(async () => {
      expect(loadValue()).not.toBe(outer);
      await Promise.resolve();
      throw failure;
    })
  ).rejects.toBe(failure);
  expect(loadValue()).toBe(outer);
  await expect(jest.isolateModulesAsync(async () => {})).resolves.toBeUndefined();
});

test('restores outer values when the synchronous callback throws', () => {
  const outer = loadValue();
  const failure = new Error('sync callback failed');
  expect(() =>
    jest.isolateModules(() => {
      throw failure;
    })
  ).toThrow(failure);
  expect(loadValue()).toBe(outer);
});

test('blocks sync isolation inside async isolation after await', async () => {
  await jest.isolateModulesAsync(async () => {
    await Promise.resolve();
    expect(() => jest.isolateModules(() => {})).toThrow('isolateModules cannot be nested');
  });
});

test('blocks async isolation inside async isolation after await', async () => {
  await jest.isolateModulesAsync(async () => {
    await Promise.resolve();
    await expect(jest.isolateModulesAsync(async () => {})).rejects.toThrow(
      'isolateModulesAsync cannot be nested'
    );
  });
});

test('blocks async isolation inside synchronous isolation', async () => {
  let nested = Promise.resolve();
  jest.isolateModules(() => {
    nested = jest.isolateModulesAsync(async () => {});
  });
  await expect(nested).rejects.toThrow('isolateModulesAsync cannot be nested');
});

test('blocks synchronous isolation inside synchronous isolation', () => {
  jest.isolateModules(() => {
    expect(() => jest.isolateModules(() => {})).toThrow('isolateModules cannot be nested');
  });
});

test('reuses existing outer mock values across await and restores them', async () => {
  const outer = loadMock();
  await jest.isolateModulesAsync(async () => {
    expect(loadMock()).toBe(outer);
    await Promise.resolve();
    expect(loadMock()).toBe(outer);
  });
  expect(loadMock()).toBe(outer);
});

test('discards mock values first evaluated inside async isolation', async () => {
  let inner: ModuleValue | undefined;
  await jest.isolateModulesAsync(async () => {
    inner = loadMock();
    await Promise.resolve();
    expect(loadMock()).toBe(inner);
  });
  expect(loadMock()).not.toBe(inner);
});

test('keeps actual values separate and restores them after async isolation', async () => {
  const outer = loadActual();
  const mocked = loadMock();
  await jest.isolateModulesAsync(async () => {
    const inner = loadActual();
    expect(inner).not.toBe(outer);
    expect(inner.token).not.toBe(outer.token);
    expect(inner).not.toBe(mocked);
    await Promise.resolve();
    expect(loadActual()).toBe(inner);
  });
  expect(loadActual()).toBe(outer);
  expect(loadMock()).toBe(mocked);
});

test('reset clears active and outer values and ends isolation without restoring old values', async () => {
  const outer = loadValue();
  const outerMock = loadMock();
  let afterReset: ModuleValue | undefined;
  let mockAfterReset: ModuleValue | undefined;
  await jest.isolateModulesAsync(async () => {
    const inner = loadValue();
    jest.resetModules();
    afterReset = loadValue();
    mockAfterReset = loadMock();
    expect(afterReset).not.toBe(inner);
    expect(afterReset).not.toBe(outer);
    expect(afterReset.token).not.toBe(inner.token);
    expect(afterReset.token).not.toBe(outer.token);
    expect(mockAfterReset).not.toBe(outerMock);
    await jest.isolateModulesAsync(async () => {});
  });
  expect(loadValue()).toBe(afterReset);
  expect(loadMock()).toBe(mockAfterReset);
});
