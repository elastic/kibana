/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('reuses replacement handles and restores own property descriptors', () => {
  const object = { value: 1 };
  Object.defineProperty(object, 'value', { enumerable: false });
  const descriptor = Object.getOwnPropertyDescriptor(object, 'value');
  const replaced = jest.replaceProperty(object, 'value', 2);

  expect(replaced.replaceValue(3)).toBe(replaced);
  expect(jest.replaceProperty(object, 'value', 4)).toBe(replaced);
  expect(Object.getOwnPropertyDescriptor(object, 'value')).toEqual({ ...descriptor, value: 4 });

  replaced.restore();
  expect(Object.getOwnPropertyDescriptor(object, 'value')).toEqual(descriptor);
  object.value = 5;
  jest.restoreAllMocks();
  expect(object.value).toBe(5);
});

it('removes inherited property replacements without changing the prototype', () => {
  const prototype = { value: 1 };
  const object: typeof prototype = Object.create(prototype);
  const replaced = jest.replaceProperty(object, 'value', 2);

  expect(Object.hasOwn(object, 'value')).toBe(true);
  replaced.restore();
  expect(Object.hasOwn(object, 'value')).toBe(false);
  expect(object.value).toBe(1);
  expect(prototype.value).toBe(1);
});

it('restores ignored replacement handles and spies together and releases them', () => {
  const object = { value: 1, method: () => 'original' };
  jest.replaceProperty(object, 'value', 2);
  const spy = jest.spyOn(object, 'method').mockReturnValue('mocked');
  object.method();

  jest.clearAllMocks();
  expect(spy).not.toHaveBeenCalled();
  expect(object.value).toBe(2);
  jest.resetAllMocks();
  expect(object.value).toBe(2);
  jest.restoreAllMocks();
  expect(object.value).toBe(1);
  expect(object.method()).toBe('original');

  object.value = 3;
  object.method = () => 'new implementation';
  jest.restoreAllMocks();
  expect(object.value).toBe(3);
  expect(object.method()).toBe('new implementation');
});

it('rejects accessors, functions and nonconfigurable properties', () => {
  const accessor = {
    get value() {
      return 1;
    },
  };
  const method = { value: () => 1 };
  const locked = { value: 1 };
  Object.defineProperty(locked, 'value', { configurable: false });

  expect(() => jest.replaceProperty(accessor, 'value', 2)).toThrow();
  expect(() => jest.replaceProperty(method, 'value', () => 2)).toThrow();
  expect(() => jest.replaceProperty(locked, 'value', 2)).toThrow();
});

it('reads the internal fake clock when Date remains real', () => {
  jest.useFakeTimers({ now: 1234, doNotFake: ['Date'] });

  expect(Date.now()).toBeGreaterThan(1_000_000_000);
  expect(jest.now()).toBe(1234);
  jest.advanceTimersByTime(66);
  expect(jest.now()).toBe(1300);
  jest.setSystemTime(5000);
  expect(jest.now()).toBe(5000);
});

it('observes fake Date and system-time changes through the same clock', () => {
  jest.useFakeTimers({ now: 12000 });

  expect(jest.now()).toBe(12000);
  expect(Date.now()).toBe(12000);
  jest.setSystemTime(45000);
  expect(jest.now()).toBe(45000);
  expect(Date.now()).toBe(45000);
});
