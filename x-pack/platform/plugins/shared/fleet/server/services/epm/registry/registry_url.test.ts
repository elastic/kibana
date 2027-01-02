/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RegistryResponseError } from '../../../errors';

import { getRegistryFileUrl } from './registry_url';

const mockGetConfig = jest.fn();

jest.mock('../..', () => ({
  appContextService: {
    getConfig: () => mockGetConfig(),
  },
}));

describe('getRegistryFileUrl', () => {
  beforeEach(() => {
    mockGetConfig.mockReturnValue({});
  });

  it('returns the file URL on the default registry', () => {
    expect(getRegistryFileUrl('/epr/test/test-1.0.0.zip')).toEqual(
      'https://epr.elastic.co/epr/test/test-1.0.0.zip'
    );
  });

  it('keeps the path and port of a configured registry URL', () => {
    mockGetConfig.mockReturnValue({ registryUrl: 'http://localhost:8080/registry' });

    expect(getRegistryFileUrl('/epr/test/test-1.0.0.zip.sig')).toEqual(
      'http://localhost:8080/registry/epr/test/test-1.0.0.zip.sig'
    );
  });

  it.each([
    ['@other.host:8080/epr/test/test-1.0.0.zip'],
    [':8080@other.host/epr/test/test-1.0.0.zip'],
    ['.other.host/epr/test/test-1.0.0.zip'],
    ['epr/test/test-1.0.0.zip'],
    ['https://other.host/epr/test/test-1.0.0.zip'],
    [''],
  ])('throws for a path that does not start with a slash: %s', (filePath) => {
    expect(() => getRegistryFileUrl(filePath)).toThrow(RegistryResponseError);
  });

  it.each([
    ['//other.host/test-1.0.0.zip'],
    ['/\\other.host/test-1.0.0.zip'],
    ['/@other.host/test-1.0.0.zip'],
  ])('keeps the request on the registry origin for %s', (filePath) => {
    expect(new URL(getRegistryFileUrl(filePath)).origin).toEqual('https://epr.elastic.co');
  });
});
