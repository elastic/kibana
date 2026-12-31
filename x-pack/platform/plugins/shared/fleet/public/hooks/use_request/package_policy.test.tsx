/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.

 */

import { renderHook } from '@testing-library/react';
import { useQuery } from '@kbn/react-query';

import { useGetPackagePoliciesQuery } from './package_policy';

jest.mock('@kbn/react-query', () => ({
  useQuery: jest.fn(),
}));

const mockUseQuery = useQuery as jest.Mock;

describe('useGetPackagePoliciesQuery', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseQuery.mockReturnValue({});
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
      ({ kuery }: { kuery: string }) => useGetPackagePoliciesQuery({ page: 1, perPage: 10, kuery }),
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
