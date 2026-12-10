/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import {
  SCHEDULED_REPORTS_LIST_ENDPOINT,
  type ScheduledReport,
} from '../../../../common/types/scheduled_reports';
import { useApiClient } from '../../../hooks/use_api_client';
import { useScheduledReports } from './use_scheduled_reports';

jest.mock('../../../hooks/use_api_client');

const REPORT: ScheduledReport = {
  id: 'system-digital-experience-scorecard-report-1',
  reportType: 'scorecard',
  serviceName: 'shop',
  name: 'Weekly scorecard: shop',
  lookbackDays: 7,
  schedule: { frequency: 'WEEKLY', weekday: 'MO', hour: 9, minute: 0, timeZone: 'UTC' },
  connectorId: 'email-1',
  recipients: ['team@example.com'],
  enabled: true,
};

describe('useScheduledReports', () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useApiClient).mockReturnValue({ fetch: fetchMock } as never);
  });

  it('loads the scheduled reports for an application', async () => {
    fetchMock.mockResolvedValue({ available: true, reports: [REPORT] });

    const { result } = renderHook(() => useScheduledReports('shop'));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(fetchMock).toHaveBeenCalledWith(SCHEDULED_REPORTS_LIST_ENDPOINT, {
      signal: expect.any(AbortSignal),
      params: { path: { serviceName: 'shop' } },
    });
    expect(result.current.available).toBe(true);
    expect(result.current.reports).toEqual([REPORT]);
  });

  it('surfaces availability as false when Workflows is unavailable', async () => {
    fetchMock.mockResolvedValue({ available: false, reports: [] });

    const { result } = renderHook(() => useScheduledReports('shop'));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.available).toBe(false);
    expect(result.current.reports).toEqual([]);
  });

  it('surfaces errors from the route', async () => {
    fetchMock.mockRejectedValue(new Error('network failed'));

    const { result } = renderHook(() => useScheduledReports('shop'));

    await waitFor(() => expect(result.current.error?.message).toBe('network failed'));
  });

  it('does not expose rows from the previous application while switching serviceName', async () => {
    let resolveCheckout!: (value: { available: boolean; reports: ScheduledReport[] }) => void;
    fetchMock.mockResolvedValueOnce({ available: true, reports: [REPORT] }).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveCheckout = resolve;
      })
    );

    const { result, rerender } = renderHook(
      ({ serviceName }: { serviceName: string }) => useScheduledReports(serviceName),
      { initialProps: { serviceName: 'shop' } }
    );

    await waitFor(() => expect(result.current.reports).toEqual([REPORT]));

    rerender({ serviceName: 'checkout' });

    expect(result.current.reports).toBeUndefined();
    expect(result.current.available).toBeUndefined();
    expect(result.current.isLoading).toBe(true);

    resolveCheckout({ available: true, reports: [] });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.reports).toEqual([]);
  });

  it('patches and removes reports locally without re-fetching', async () => {
    fetchMock.mockResolvedValue({ available: true, reports: [REPORT] });

    const { result } = renderHook(() => useScheduledReports('shop'));

    await waitFor(() => expect(result.current.reports).toEqual([REPORT]));

    act(() => result.current.patchReport(REPORT.id, { enabled: false }));
    expect(result.current.reports).toEqual([{ ...REPORT, enabled: false }]);

    act(() => result.current.removeReport(REPORT.id));
    expect(result.current.reports).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('preserves local mutations while adopting fresh server updates for other rows', async () => {
    const secondReport: ScheduledReport = {
      ...REPORT,
      id: 'system-digital-experience-scorecard-report-2',
      name: 'Daily scorecard: shop',
      version: 1,
    };
    const updatedReport: ScheduledReport = { ...REPORT, name: 'Edited scorecard', version: 2 };
    let resolveStaleRefresh!: (value: { available: boolean; reports: ScheduledReport[] }) => void;
    fetchMock
      .mockResolvedValueOnce({
        available: true,
        reports: [{ ...REPORT, version: 1 }, secondReport],
      })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveStaleRefresh = resolve;
        })
      );

    const { result } = renderHook(() => useScheduledReports('shop'));
    await waitFor(() => expect(result.current.reports).toHaveLength(2));

    // Start a refresh (e.g. after editing report 1), then locally disable report 2 before it resolves.
    act(() => result.current.refresh());
    act(() => result.current.patchReport(secondReport.id, { enabled: false, version: 2 }));

    await act(async () => {
      resolveStaleRefresh({ available: true, reports: [updatedReport, secondReport] });
    });
    expect(result.current.reports).toEqual([
      updatedReport,
      { ...secondReport, enabled: false, version: 2 },
    ]);
  });

  it('does not overwrite a newer server version when replaying a version-guarded toggle patch', async () => {
    let resolveRefresh!: (value: { available: boolean; reports: ScheduledReport[] }) => void;
    fetchMock
      .mockResolvedValueOnce({ available: true, reports: [{ ...REPORT, version: 2 }] })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveRefresh = resolve;
        })
      );

    const { result } = renderHook(() => useScheduledReports('shop'));
    await waitFor(() => expect(result.current.reports).toHaveLength(1));

    act(() => result.current.refresh());
    act(() =>
      result.current.patchReport(REPORT.id, (report) =>
        report.version !== undefined && report.version > 2
          ? {}
          : { enabled: false, ...(report.version === 2 ? { version: 3 } : {}) }
      )
    );

    const newerFromOtherSession: ScheduledReport = { ...REPORT, enabled: true, version: 4 };
    await act(async () => {
      resolveRefresh({ available: true, reports: [newerFromOtherSession] });
    });

    expect(result.current.reports).toEqual([newerFromOtherSession]);
  });
});
