/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0 and the Server Side Public License, v 1; you may not use this file except
 * in compliance with, at your election, the Elastic License 2.0 or the Server
 * Side Public License, v 1.
 */

import { renderHook } from '@testing-library/react';
import { useQuery } from '@tanstack/react-query';

import { sendRequest } from './use_request';
import { useGetPackagePoliciesQuery } from './package_policy';

jest.mock('@tanstack/react-query', () => ({
  useQuery: jest.fn(),
}));

jest.mock('./use_request', () => ({
  ...jest.requireActual('./use_request'),
  sendRequest: jest.fn(),
}));

const mockUseQuery = useQuery as jest.Mock;
const mockSendRequest = sendRequest as jest.Mock;

describe('useGetPackagePoliciesQuery', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseQuery.mockReturnValue({});
    mockSendRequest.mockResolvedValue({ data: { items: [] } });
  });

  it('includes the query in the cache key', () => {
    renderHook(() => useGetPackagePoliciesQuery({ page: 1, perPage: 10, query: 'name:foo' }));

    expect(mockUseQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ['GET_PACKAGE_POLICIES', 1, 10, 'name:foo'],
      })
    );
  });

  it('uses a different cache key when the query changes', () => {
    const { rerender } = renderHook(
      ({ query }: { query: string }) => useGetPackagePoliciesQuery({ page: 1, perPage: 10, query }),
      { initialProps: { query: 'name:foo' } }
    );

    rerender({ query: 'name:bar' });

    const queryKeys = mockUseQuery.mock.calls.map(([options]) => options.queryKey);
    expect(queryKeys).toContainEqual(['GET_PACKAGE_POLICIES', 1, 10, 'name:foo']);
    expect(queryKeys).toContainEqual(['GET_PACKAGE_POLICIES', 1, 10, 'name:bar']);
  });
});
