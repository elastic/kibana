/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  buildVaultReference,
  isLoopbackVaultAddress,
  isValidVaultField,
  isValidVaultPath,
  parseVaultReference,
} from './vault_reference';

describe('vault reference', () => {
  it('builds a reference, trimming input and outer slashes', () => {
    expect(buildVaultReference({ connection: ' prod ', path: '/myapp/creds/', field: 'pw ' })).toBe(
      'vault://prod@myapp/creds#pw'
    );
  });

  it('round-trips', () => {
    const parts = { connection: 'prod', path: 'myapp/creds', field: 'password' };
    expect(parseVaultReference(buildVaultReference(parts))).toEqual(parts);
  });

  it.each([
    'plain value',
    'Bearer vault://prod@myapp/creds#password',
    'vault://myapp/creds#password',
    'vault://prod@myapp/creds',
    'vault://prod@a%2Fb#c',
    undefined,
  ])('does not map %s to the form', (value) => {
    expect(parseVaultReference(value)).toBeUndefined();
  });

  it.each([
    ['myapp/creds', true],
    [' /myapp/creds/ ', true],
    ['my app/creds', false],
    ['myapp/creds#x', false],
    ['', false],
  ])('validates the path %j as %s', (path, expected) => {
    expect(isValidVaultPath(path)).toBe(expected);
  });

  it.each([
    ['password', true],
    [' password ', true],
    ['password extra', false],
    ['a/b', false],
    ['', false],
  ])('validates the field %j as %s', (field, expected) => {
    expect(isValidVaultField(field)).toBe(expected);
  });

  it.each([
    ['https://localhost:8200', true],
    ['http://127.0.0.1:8200', true],
    ['https://127.1.2.3:8200', true],
    ['https://[::1]:8200', true],
    ['https://vault.example.com:8200', false],
    ['https://10.0.0.5:8200', false],
    ['not a url', false],
    ['', false],
  ])('checks whether %j is a loopback Vault address (%s)', (address, expected) => {
    expect(isLoopbackVaultAddress(address)).toBe(expected);
  });
});
