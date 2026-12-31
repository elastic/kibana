/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0 and the Server Side Public License, v 1; you may not use this file except
 * in compliance with, at your election, the Elastic License 2.0 or the Server
 * Side Public License, v 1.
 */

import { renderHook } from '@testing-library/react';
import { useQuery } from '@kbn/react-query';

import { sendRequest } from './use_request';
import { useGetPackagePoliciesQuery } from './package_policy';

jest.mock('@kbn/react-query', () => ({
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
    const query = { page: 1, perPage: 10, kuery: 'name:foo' };

    renderHook(() => useGetPackagePoliciesQuery(query));

    expect(mockUseQuery).toHaveBeenCalledWith(
      ['packagePolicies', query],
      expect.any(Function),
      expect.anything()
    );
  });

  it('uses a different cache key when the query changes', () => {
    const { rerender } = renderHook(
      ({ kuery }: { kuery: string }) =>
        useGetPackagePoliciesQuery({ page: 1, perPage: 10, kuery }),
      { initialProps: { kuery: 'name:foo' } }
    );

    rerender({ kuery: 'name:bar' });

    const queryKeys = mockUseQuery.mock.calls.map(([queryKey]) => queryKey);
    expect(queryKeys).toContainEqual([
      'packagePolicies',
      { page: 1, perPage: 10, kuery: 'name:foo' },
    ]);
    expect(queryKeys).toContainEqual([
      'packagePolicies',
      { page: 1, perPage: 10, kuery: 'name:bar' },
    ]);
  });
});
