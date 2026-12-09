/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useKibana } from '../../hooks/use_kibana';
import { resetScanToastState, useScanFinishedToasts } from './scan_toast';
import { makeConnectorScans, makeScan } from './test_utils';
import { useScans } from './use_scans';

jest.mock('../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));
jest.mock('@kbn/react-kibana-mount', () => ({ toMountPoint: (node: unknown) => node }));
jest.mock('./use_scans', () => ({
  useScans: jest.fn(),
  useStartScan: () => ({ start: jest.fn() }),
}));

const addSuccess = jest.fn();
const addDanger = jest.fn();

const setScans = (...scans: ReturnType<typeof makeScan>[]) =>
  (useScans as jest.Mock).mockReturnValue({ connectors: scans.map((s) => makeConnectorScans(s)) });

describe('useScanFinishedToasts', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetScanToastState();
    (useKibana as jest.Mock).mockReturnValue({
      services: {
        notifications: { toasts: { addSuccess, addDanger } },
        appParams: { history: { push: jest.fn() } },
      },
    });
  });

  it('toasts once when a scan seen running is done, even across page remounts', () => {
    setScans(makeScan({ state: 'running' }));
    const first = renderHook(() => useScanFinishedToasts());
    expect(addSuccess).not.toHaveBeenCalled();

    setScans(makeScan({ state: 'done', counts: { services: 140, services_needing_owner: 23 } }));
    first.rerender();
    expect(addSuccess).toHaveBeenCalledTimes(1);
    expect(addSuccess.mock.calls[0][0].title).toBe(
      'GitHub scan done · 53 teams, 140 services, 23 need an owner'
    );

    // Another page mounts the shell again: no second toast.
    first.unmount();
    renderHook(() => useScanFinishedToasts());
    expect(addSuccess).toHaveBeenCalledTimes(1);
  });

  it('does not toast for a scan that was already finished when the page opened', () => {
    setScans(makeScan({ state: 'done' }));
    renderHook(() => useScanFinishedToasts());
    expect(addSuccess).not.toHaveBeenCalled();
    expect(addDanger).not.toHaveBeenCalled();
  });

  it('toasts a failure with the error', () => {
    setScans(makeScan({ state: 'running' }));
    const hook = renderHook(() => useScanFinishedToasts());
    setScans(makeScan({ state: 'failed', error: 'Bad credentials' }));
    hook.rerender();
    expect(addDanger).toHaveBeenCalledTimes(1);
    expect(addDanger.mock.calls[0][0].title).toBe('GitHub scan failed');
  });

  it('stays quiet for a scan the person stopped', () => {
    setScans(makeScan({ state: 'running' }));
    const hook = renderHook(() => useScanFinishedToasts());
    setScans(makeScan({ state: 'stopped' }));
    hook.rerender();
    expect(addSuccess).not.toHaveBeenCalled();
    expect(addDanger).not.toHaveBeenCalled();
  });
});
