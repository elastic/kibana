/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Mock } from 'vitest';
import React from 'react';
import { waitFor, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import * as api from './api';
import { SECURITY_SOLUTION_OWNER } from '../../common/constants';
import { useGetTags } from './use_get_tags';
import { useToasts } from '../common/lib/kibana';
import { useCasesContext } from '../components/cases_context/use_cases_context';

vi.mock('./api');
vi.mock('../common/lib/kibana');
vi.mock('../components/cases_context/use_cases_context', () => {
  const mockedModule = {
    useCasesContext: vi.fn(),
  };
  return { ...mockedModule, default: mockedModule };
});

describe('useGetTags', () => {
  const abortCtrl = new AbortController();

  const getWrapper = () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    return function Wrapper({ children }: React.PropsWithChildren<{}>) {
      return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
    };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    (useCasesContext as Mock).mockReturnValue({ owner: [SECURITY_SOLUTION_OWNER] });
  });

  it('calls getTags api', () => {
    const spyOnGetTags = vi.spyOn(api, 'getTags');
    renderHook(() => useGetTags(), { wrapper: getWrapper() });

    expect(spyOnGetTags).toHaveBeenCalledWith({
      owner: [SECURITY_SOLUTION_OWNER],
      signal: abortCtrl.signal,
    });
  });

  it('displays and error toast when an error occurs', async () => {
    const addError = vi.fn();
    (useToasts as Mock).mockReturnValue({ addError });
    const spyOnGetTags = vi.spyOn(api, 'getTags');
    spyOnGetTags.mockImplementation(() => {
      throw new Error('Something went wrong');
    });
    renderHook(() => useGetTags(), { wrapper: getWrapper() });

    await waitFor(() => expect(addError).toHaveBeenCalled());
  });
});
