/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { useSourceRescan } from './use_source_rescan';

const mockStart = jest.fn();
const mockAddInfo = jest.fn();
let mockScans: Array<{ source: string; connector_id: string; latest: { state: string } }> = [];
jest.mock('../../../data/sandbox_connectors/use_fetch_sandbox_connectors', () => ({
  useFetchSandboxConnectors: () => ({
    data: {
      connectors: [
        { id: 'c-gh', name: 'GitHub', connector_type_id: '.github', is_preconfigured: false },
        { id: 'c-r', name: 'Rootly', connector_type_id: '.rootly', is_preconfigured: false },
      ],
    },
  }),
}));
jest.mock('../../../data/source_scan/use_scans', () => ({
  useScans: () => ({ connectors: mockScans }),
  useStartScan: () => ({ start: mockStart, isStarting: false }),
}));
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { notifications: { toasts: { addInfo: mockAddInfo } } } }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockScans = [];
});

describe('useSourceRescan', () => {
  it('starts the scan of the source with its connector and toasts', () => {
    const { result } = renderHook(() => useSourceRescan());
    const github = result.current.sources.find(({ key }) => key === 'c-gh')!;

    act(() => result.current.rescan(github, 'GitHub'));

    expect(mockStart).toHaveBeenCalledWith('github', 'c-gh');
    expect(mockAddInfo).toHaveBeenCalledWith({ title: 'Scanning GitHub…' });
  });

  it('lists the cluster data row only when its scan exists', () => {
    mockScans = [{ source: 'elasticsearch', connector_id: 'data', latest: { state: 'done' } }];
    const { result } = renderHook(() => useSourceRescan());
    expect(result.current.sources.map(({ key }) => key)).toEqual(['elasticsearch', 'c-gh', 'c-r']);
  });

  it('does nothing for a source that cannot be scanned', () => {
    const { result } = renderHook(() => useSourceRescan());
    act(() => result.current.rescan({ key: 'slack', filterValue: 'slack' }, 'Slack'));
    expect(mockStart).not.toHaveBeenCalled();
  });

  it('knows which sources scan right now', () => {
    mockScans = [
      { source: 'github', connector_id: 'c-gh', latest: { state: 'running' } },
      { source: 'rootly', connector_id: 'c-r', latest: { state: 'done' } },
    ];
    const { result } = renderHook(() => useSourceRescan());
    const row = (key: string) => result.current.sources.find((source) => source.key === key)!;
    expect(result.current.isScanning(row('c-gh'))).toBe(true);
    expect(result.current.isScanning(row('c-r'))).toBe(false);
  });
});
