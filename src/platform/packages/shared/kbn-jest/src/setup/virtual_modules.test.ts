/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { cachedNamedMock } from './fixtures/cached_named_mock';

const virtualConfigPath = '/kbn-rstest-virtual/config';
const throwingConfigPath = '/kbn-rstest-virtual/throwing';

jest.mock(virtualConfigPath, () => ({ value: 'virtual' }), { virtual: true });
jest.mock(
  throwingConfigPath,
  () => {
    throw new Error('virtual factory failed');
  },
  { virtual: true }
);
jest.mock('./fixtures/virtual_original', () => ({ token: 'virtual' }), { virtual: true });

interface VirtualValue {
  value: string;
}

interface VirtualNamespace extends VirtualValue {
  default: VirtualValue;
}

const loadVirtual = (request: string): Promise<VirtualNamespace> => import(request);
const requireVirtual = (): VirtualValue => require('/kbn-rstest-virtual/config' as const);

test('preserves explicit names on shared mock functions', () => {
  expect(cachedNamedMock).toMatchInlineSnapshot(`[MockFunction cached]`);
});

test('keeps virtual import namespaces and CommonJS mock identities', async () => {
  const namespace = await loadVirtual(virtualConfigPath);
  const required = requireVirtual();
  expect(namespace.value).toBe('virtual');
  expect(namespace.default).toBe(required);
  expect(required).toBe(jest.requireMock('/kbn-rstest-virtual/config' as const));
});

test('requireActual rejects missing virtual modules and retains existing originals', () => {
  expect(() => jest.requireActual('/kbn-rstest-virtual/config' as const)).toThrow(
    /Cannot find module/
  );
  expect(jest.requireMock('./fixtures/virtual_original').token).toBe('virtual');
  expect(jest.requireActual('./fixtures/virtual_original').token).toEqual({});
});

test('evaluates an import request immediately and exactly once', async () => {
  let evaluations = 0;
  const getRequest = (): string => {
    evaluations++;
    return virtualConfigPath;
  };
  const result = import(getRequest());
  expect(evaluations).toBe(1);
  expect((await result).value).toBe('virtual');
  expect(evaluations).toBe(1);
});

test('retains the Jest transform behavior when a request expression throws', () => {
  const failure = new Error('request expression failed');
  const getRequest = (): string => {
    throw failure;
  };
  expect(() => import(getRequest())).toThrow(failure);
});

test('rejects asynchronously when a virtual factory throws', async () => {
  const result = import(throwingConfigPath);
  expect(typeof result.then).toBe('function');
  await expect(result).rejects.toThrow('virtual factory failed');
});

test('uses the original import loader when no mock exists', async () => {
  const request = 'node:path';
  const actual: typeof import('node:path') = await import(request);
  expect(typeof actual.join).toBe('function');
  expect(actual.join('first', 'second')).toContain('second');
});

test('rejects asynchronously when an unmocked module is missing', async () => {
  const request = '/kbn-rstest-virtual/unmocked';
  const result = import(request);
  expect(typeof result.then).toBe('function');
  await expect(result).rejects.toThrow();
});
