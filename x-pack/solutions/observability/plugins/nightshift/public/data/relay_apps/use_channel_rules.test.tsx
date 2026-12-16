/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, act, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import {
  RELAY_APP_CHANNEL_RULES_QUERY_KEY,
  useChannelRules,
  useSaveChannelRules,
} from './use_channel_rules';
import { useKibana } from '../../hooks/use_kibana';

jest.mock('../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));

const httpGet = jest.fn();
const httpPut = jest.fn();
const addError = jest.fn();
const route = '/internal/elastic_apps/slack/channel_rules';
const body = { rules: [{ pattern: 'inc-*', autojoin: false }], revision: 'r1' };

const saveInAct = async (save: ReturnType<typeof useSaveChannelRules>['save']) => {
  let outcome: Awaited<ReturnType<typeof save>> | undefined;
  await act(async () => {
    outcome = await save(body);
  });
  return outcome;
};

const setup = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, wrapper };
};

describe('channel rules hooks', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useKibana).mockReturnValue({
      services: { http: { get: httpGet, put: httpPut }, notifications: { toasts: { addError } } },
    } as unknown as ReturnType<typeof useKibana>);
  });

  it('reads the rules, revision and autojoin permission', async () => {
    httpGet.mockResolvedValue({ rules: body.rules, revision: 'r1', canAutojoin: true });
    const { wrapper } = setup();

    const { result } = renderHook(() => useChannelRules(), { wrapper });

    await waitFor(() => expect(result.current.revision).toBe('r1'));
    expect(result.current).toMatchObject({
      rules: body.rules,
      canAutojoin: true,
      isUnsupported: false,
    });
    expect(httpGet).toHaveBeenCalledWith(route, expect.any(Object));
  });

  it('flags a Relay without channel rules', async () => {
    httpGet.mockResolvedValue({ rules: [], revision: '', canAutojoin: false, unsupported: true });
    const { wrapper } = setup();

    const { result } = renderHook(() => useChannelRules(), { wrapper });

    await waitFor(() => expect(result.current.isUnsupported).toBe(true));
  });

  it('puts the body and caches the saved rules', async () => {
    const saved = { rules: body.rules, revision: 'r2', canAutojoin: false };
    httpPut.mockResolvedValue(saved);
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useSaveChannelRules(), { wrapper });

    expect(await saveInAct(result.current.save)).toBe('saved');

    expect(httpPut).toHaveBeenCalledWith(route, { body: JSON.stringify(body) });
    expect(queryClient.getQueryData(RELAY_APP_CHANNEL_RULES_QUERY_KEY)).toEqual(saved);
  });

  it('reloads the rules without a toast on a stale revision', async () => {
    httpPut.mockRejectedValue({ body: { statusCode: 409 } });
    const { queryClient, wrapper } = setup();
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useSaveChannelRules(), { wrapper });

    expect(await saveInAct(result.current.save)).toBe('stale');

    expect(invalidate).toHaveBeenCalledWith({ queryKey: RELAY_APP_CHANNEL_RULES_QUERY_KEY });
    expect(addError).not.toHaveBeenCalled();
  });

  it('toasts any other failure', async () => {
    httpPut.mockRejectedValue(new Error('boom'));
    const { wrapper } = setup();
    const { result } = renderHook(() => useSaveChannelRules(), { wrapper });

    expect(await saveInAct(result.current.save)).toBe('failed');

    expect(addError).toHaveBeenCalled();
  });
});
