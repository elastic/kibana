/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { SourceScanStatus } from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../hooks/use_kibana';
import { makeScan } from './test_utils';
import { shouldStartDataScan, useStartDataScan } from './use_start_data_scan';

jest.mock('../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));

const NOW = Date.parse('2026-01-01T12:00:00Z');
const MINUTE = 60 * 1000;
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const dataScan = (overrides: Parameters<typeof makeScan>[0] = {}) =>
  makeScan({ source: 'elasticsearch', connector_id: 'data', ...overrides });

describe('shouldStartDataScan', () => {
  it.each<[string, SourceScanStatus | null, boolean, boolean, string]>([
    ['no scan yet', null, false, true, 'no-scan'],
    ['a start in flight', null, true, false, 'in-flight'],
    ['running', dataScan({ state: 'running', finished_at: undefined }), false, false, 'running'],
    ['done 10 minutes ago', dataScan({ finished_at: ago(10 * MINUTE) }), false, false, 'fresh'],
    ['done 30 minutes ago', dataScan({ finished_at: ago(30 * MINUTE) }), false, true, 'stale'],
    [
      'failed',
      dataScan({ state: 'failed', finished_at: ago(MINUTE) }),
      false,
      true,
      'not-successful',
    ],
    [
      'stopped',
      dataScan({ state: 'stopped', finished_at: ago(MINUTE) }),
      false,
      true,
      'not-successful',
    ],
    ['unreadable time', dataScan({ finished_at: 'never' }), false, true, 'stale'],
  ])('%s', (_, latestScan, inFlight, start, reason) => {
    expect(shouldStartDataScan({ latestScan, now: NOW, inFlight })).toEqual({ start, reason });
  });
});

describe('useStartDataScan', () => {
  const setup = (latest: SourceScanStatus | null) => {
    let finishPost!: () => void;
    const fetch = jest.fn((endpoint: string) => {
      if (endpoint.startsWith('GET')) {
        return Promise.resolve({ status: latest });
      }
      return new Promise((resolve) => {
        finishPost = () =>
          resolve({
            started: true,
            status: dataScan({ state: 'running', finished_at: undefined }),
          });
      });
    });
    (useKibana as jest.Mock).mockReturnValue({
      services: {
        nightshiftInvestigations: { investigationsClient: { fetch } },
        notifications: { toasts: { addError: jest.fn() } },
      },
    });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
    );
    const hook = renderHook(() => useStartDataScan(), { wrapper });
    const posts = () => fetch.mock.calls.filter(([endpoint]) => endpoint.startsWith('POST'));
    return { hook, fetch, posts, finish: () => finishPost() };
  };

  it('posts once to the elasticsearch source, however often it is asked while in flight', async () => {
    const { hook, posts, finish } = setup(null);
    await waitFor(() => expect(hook.result.current.isLoading).toBe(false));

    act(() => {
      hook.result.current.startDataScan();
      hook.result.current.startDataScan();
    });
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toEqual([
      'POST /internal/nightshift/sources/{source}/_scan',
      expect.objectContaining({
        params: { path: { source: 'elasticsearch' }, body: { connector_id: 'data' } },
      }),
    ]);
    expect(hook.result.current.startDataScan()).toMatchObject({ start: false });
    await act(async () => finish());
    await waitFor(() => expect(hook.result.current.status?.state).toBe('running'));
    expect(hook.result.current.startDataScan()).toEqual({ start: false, reason: 'running' });
    expect(posts()).toHaveLength(1);
  });

  it('does not post when a data scan finished well a few minutes ago', async () => {
    const { hook, posts } = setup(
      dataScan({ finished_at: new Date(Date.now() - 5 * MINUTE).toISOString() })
    );
    await waitFor(() => expect(hook.result.current.status?.state).toBe('done'));
    act(() => {
      expect(hook.result.current.startDataScan()).toEqual({ start: false, reason: 'fresh' });
    });
    expect(posts()).toHaveLength(0);
  });
});
