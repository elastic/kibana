/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC, PropsWithChildren } from 'react';
import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';

import { useConfirmOpenUnverified } from '../../applications/integrations/hooks/use_confirm_open_unverified';

import { sendRequestForRq } from './use_request';
import { useGetPackageInfoByKeyQuery } from './epm';

jest.mock('./use_request', () => ({
  ...jest.requireActual('./use_request'),
  sendRequestForRq: jest.fn(),
}));

jest.mock('../../applications/integrations/hooks/use_confirm_open_unverified', () => ({
  useConfirmOpenUnverified: jest.fn(),
}));

jest.setTimeout(30_000);

const verificationError = {
  message: 'Failed to verify package',
  statusCode: 400,
  attributes: { type: 'verification_failed' },
};

const packageInfo = { item: { name: 'apache_tomcat', version: '1.13.4' } };

describe('useGetPackageInfoByKeyQuery', () => {
  const confirmOpenUnverified = jest.fn();
  let wrapper: FC<PropsWithChildren>;

  const getRequestedQueries = () =>
    jest.mocked(sendRequestForRq).mock.calls.map(([config]) => config.query);

  beforeEach(() => {
    confirmOpenUnverified.mockReset();
    jest.mocked(useConfirmOpenUnverified).mockReturnValue(confirmOpenUnverified);
    jest.mocked(sendRequestForRq).mockReset();
    // The registry rejects the package until the request carries ignoreUnverified
    jest.mocked(sendRequestForRq).mockImplementation(async ({ query }) => {
      if (query?.ignoreUnverified) {
        return packageInfo;
      }
      throw verificationError;
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    wrapper = ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
  });

  it('asks for confirmation once for a verification error, however often it renders', async () => {
    confirmOpenUnverified.mockReturnValue(new Promise(() => {}));

    const { result, rerender } = renderHook(
      () => useGetPackageInfoByKeyQuery('apache_tomcat', '1.13.4'),
      { wrapper }
    );
    await waitFor(() => expect(result.current.error).toEqual(verificationError));

    rerender();
    rerender();
    rerender();
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    expect(confirmOpenUnverified).toHaveBeenCalledTimes(1);
    expect(confirmOpenUnverified).toHaveBeenCalledWith('apache_tomcat');
  });

  it('fetches the package again with ignoreUnverified once the user confirms', async () => {
    confirmOpenUnverified.mockResolvedValue(true);

    const { result } = renderHook(() => useGetPackageInfoByKeyQuery('apache_tomcat', '1.13.4'), {
      wrapper,
    });

    await waitFor(() => expect(result.current.data).toEqual(packageInfo));

    expect(result.current.error).toBeNull();
    expect(confirmOpenUnverified).toHaveBeenCalledTimes(1);
    const queries = getRequestedQueries();
    expect(queries).toHaveLength(2);
    expect(queries[0]).not.toHaveProperty('ignoreUnverified');
    expect(queries[1]).toEqual({ ignoreUnverified: true });
  });

  it('does not fetch again nor ask again when the user cancels', async () => {
    confirmOpenUnverified.mockResolvedValue(false);

    const { result, rerender } = renderHook(
      () => useGetPackageInfoByKeyQuery('apache_tomcat', '1.13.4'),
      { wrapper }
    );
    await waitFor(() => expect(confirmOpenUnverified).toHaveBeenCalledTimes(1));
    rerender();
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    expect(confirmOpenUnverified).toHaveBeenCalledTimes(1);
    expect(sendRequestForRq).toHaveBeenCalledTimes(1);
    expect(result.current.error).toEqual(verificationError);
    expect(result.current.data).toBeUndefined();
  });

  it('does not ask for confirmation for other errors', async () => {
    jest.mocked(sendRequestForRq).mockRejectedValue({ message: 'Not found', statusCode: 404 });

    const { result } = renderHook(() => useGetPackageInfoByKeyQuery('apache_tomcat', '1.13.4'), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(confirmOpenUnverified).not.toHaveBeenCalled();
  });

  it('does not ask for confirmation when the caller already ignores verification', async () => {
    const { result } = renderHook(
      () => useGetPackageInfoByKeyQuery('apache_tomcat', '1.13.4', { ignoreUnverified: true }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.data).toEqual(packageInfo));

    expect(confirmOpenUnverified).not.toHaveBeenCalled();
    expect(getRequestedQueries()).toEqual([{ ignoreUnverified: true }]);
  });
});
