/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { useKibana } from '../../hooks/use_kibana';
import {
  SCANS_POLL_IDLE_MS,
  SCANS_POLL_RUNNING_MS,
  scansRefetchInterval,
  useScans,
} from './use_scans';
import { makeConnectorScans, makeScan } from './test_utils';

jest.mock('../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));

describe('scansRefetchInterval', () => {
  it('polls every 3 seconds only while a scan runs, otherwise every minute', () => {
    const base = { connectors: [], any_failed_recently: false };
    expect(scansRefetchInterval({ ...base, any_running: true })).toBe(SCANS_POLL_RUNNING_MS);
    expect(SCANS_POLL_RUNNING_MS).toBe(3000);
    expect(scansRefetchInterval({ ...base, any_running: false })).toBe(SCANS_POLL_IDLE_MS);
    expect(scansRefetchInterval(undefined)).toBe(SCANS_POLL_IDLE_MS);
  });
});

describe('useScans', () => {
  it('returns the connectors and the flags, ignoring entries without a scan', async () => {
    const fetch = jest.fn().mockResolvedValue({
      connectors: [makeConnectorScans(makeScan({ state: 'running' })), { source: 'x' }],
      any_running: true,
      any_failed_recently: false,
    });
    (useKibana as jest.Mock).mockReturnValue({
      services: { nightshiftInvestigations: { investigationsClient: { fetch } } },
    });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useScans(), { wrapper });
    await waitFor(() => expect(result.current.connectors).toHaveLength(1));
    expect(result.current.anyRunning).toBe(true);
    expect(fetch).toHaveBeenCalledWith('GET /internal/nightshift/scans', expect.anything());
  });
});
