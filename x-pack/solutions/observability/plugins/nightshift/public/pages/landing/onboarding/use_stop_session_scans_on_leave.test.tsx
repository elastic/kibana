/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render } from '@testing-library/react';
import { useKibana } from '../../../hooks/use_kibana';
import { useScans } from '../../../data/source_scan/use_scans';
import { useSessionScanIds } from '../../../components/entities/sandbox_connector/use_scan_feed';
import { makeConnectorScans, makeScan } from '../../../data/source_scan/test_utils';
import {
  STOP_ON_LEAVE_DELAY_MS,
  useStopSessionScansOnLeave,
} from './use_stop_session_scans_on_leave';

jest.mock('../../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));
jest.mock('../../../data/source_scan/use_scans');
jest.mock('../../../components/entities/sandbox_connector/use_scan_feed', () => ({
  useSessionScanIds: jest.fn(),
}));

const fetch = jest.fn();

function Probe() {
  useStopSessionScansOnLeave();
  return null;
}

const setup = (sessionIds: string[]) => {
  jest.mocked(useKibana).mockReturnValue({
    services: { nightshiftInvestigations: { investigationsClient: { fetch } } },
  } as never);
  jest.mocked(useSessionScanIds).mockReturnValue(sessionIds);
  jest.mocked(useScans).mockReturnValue({
    connectors: [
      makeConnectorScans(makeScan({ scan_id: 's-gh', source: 'github', state: 'running' })),
      makeConnectorScans(
        makeScan({ scan_id: 's-rt', source: 'rootly', connector_id: 'rt', state: 'running' })
      ),
      makeConnectorScans(
        makeScan({ scan_id: 's-pd', source: 'pagerduty', connector_id: 'pd', state: 'done' })
      ),
    ],
  } as never);
};

describe('useStopSessionScansOnLeave', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    fetch.mockReset().mockResolvedValue({});
  });
  afterEach(() => jest.useRealTimers());

  it('stops only the running scans of this visit when the step unmounts', () => {
    setup(['s-gh', 's-pd']);
    const { unmount } = render(<Probe />);
    unmount();
    act(() => {
      jest.advanceTimersByTime(STOP_ON_LEAVE_DELAY_MS + 1);
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      'POST /internal/nightshift/sources/{source}/_scan/{scan_id}/_stop',
      { params: { path: { source: 'github', scan_id: 's-gh' } }, signal: null }
    );
  });

  it('stops nothing on a re-render or a strict-mode unmount and remount', () => {
    setup(['s-gh']);
    const { rerender, unmount } = render(
      <React.StrictMode>
        <Probe />
      </React.StrictMode>
    );
    rerender(
      <React.StrictMode>
        <Probe />
      </React.StrictMode>
    );
    act(() => {
      jest.advanceTimersByTime(STOP_ON_LEAVE_DELAY_MS + 1);
    });
    expect(fetch).not.toHaveBeenCalled();
    unmount();
  });

  it('stops running session scans when the tab is hidden for good', () => {
    setup(['s-gh', 's-rt']);
    const { unmount } = render(<Probe />);
    window.dispatchEvent(new Event('pagehide'));
    expect(fetch).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('never throws when a stop fails', async () => {
    setup(['s-gh']);
    fetch.mockRejectedValue(new Error('boom'));
    const { unmount } = render(<Probe />);
    unmount();
    expect(() =>
      act(() => {
        jest.advanceTimersByTime(STOP_ON_LEAVE_DELAY_MS + 1);
      })
    ).not.toThrow();
  });
});
