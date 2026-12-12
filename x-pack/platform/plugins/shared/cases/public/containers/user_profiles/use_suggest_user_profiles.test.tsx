/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Mock } from 'vitest';
import type { PropsWithChildren } from 'react';
import React from 'react';
import { GENERAL_CASES_OWNER } from '../../../common/constants';
import { waitFor, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { useToasts } from '../../common/lib/kibana';

import * as api from './api';
import { useSuggestUserProfiles } from './use_suggest_user_profiles';

vi.mock('../../common/lib/kibana');
vi.mock('./api');

describe('useSuggestUserProfiles', () => {
  const props = {
    name: 'elastic',
    owners: [GENERAL_CASES_OWNER],
  };

  const addSuccess = vi.fn();
  (useToasts as Mock).mockReturnValue({ addSuccess, addError: vi.fn() });

  const createWrapper = () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
      logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });

    return function Wrapper({ children }: PropsWithChildren<{}>) {
      return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
    };
  };

  it('calls suggestUserProfiles with correct arguments', async () => {
    const spyOnSuggestUserProfiles = vi.spyOn(api, 'suggestUserProfiles');

    renderHook(() => useSuggestUserProfiles(props), {
      wrapper: createWrapper(),
    });

    await waitFor(() =>
      expect(spyOnSuggestUserProfiles).toHaveBeenCalledWith({
        ...props,
        size: 10,
        http: expect.anything(),
        signal: expect.anything(),
      })
    );
  });

  it('shows a toast error message when an error occurs in the response', async () => {
    const spyOnSuggestUserProfiles = vi.spyOn(api, 'suggestUserProfiles');

    spyOnSuggestUserProfiles.mockImplementation(() => {
      throw new Error('Something went wrong');
    });

    const addError = vi.fn();
    (useToasts as Mock).mockReturnValue({ addSuccess, addError });

    const { result } = renderHook(() => useSuggestUserProfiles(props), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(addError).toHaveBeenCalled();
  });
});
