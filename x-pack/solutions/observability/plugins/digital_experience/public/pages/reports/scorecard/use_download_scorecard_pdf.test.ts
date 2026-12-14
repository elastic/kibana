/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { downloadBlob } from '../../../utils/download_blob';
import { useDownloadScorecardPdf } from './use_download_scorecard_pdf';

jest.mock('../../../hooks/use_kibana_services');
jest.mock('../../../utils/download_blob');
jest.mock('../../../hooks/use_time_range', () => ({
  useTimeRange: () => ({
    timeRange: { rangeFrom: '2026-11-09T00:00:00.000Z', rangeTo: '2026-11-16T00:00:00.000Z' },
  }),
}));
jest.mock('../../../hooks/use_formatters', () => ({
  useFormatters: () => ({ timeZone: 'Europe/Paris' }),
}));
jest.mock('../../../hooks/use_environment', () => ({
  useEnvironment: () => ({ environment: 'production' }),
}));
jest.mock('../../../hooks/use_overview_search', () => ({
  useOverviewSearchParams: () => ({ filters: '!(filters)', kuery: undefined }),
}));

const fetch = jest.fn();
const addError = jest.fn();

const pdfResponse = (headers: Record<string, string>, blob = new Blob(['%PDF-'])) => ({
  response: { blob: () => Promise.resolve(blob), headers: new Headers(headers) },
});

describe('useDownloadScorecardPdf', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useKibanaServices).mockReturnValue({
      http: { fetch },
      notifications: { toasts: { addError } },
    } as unknown as ReturnType<typeof useKibanaServices>);
  });

  it('downloads the PDF of the time range, environment and filters the page shows', async () => {
    const blob = new Blob(['%PDF-']);
    fetch.mockResolvedValue(
      pdfResponse({ 'content-disposition': 'attachment; filename="scorecard-shop.pdf"' }, blob)
    );
    const { result } = renderHook(() => useDownloadScorecardPdf('shop/web'));

    await act(async () => {
      await result.current.download();
    });

    expect(fetch).toHaveBeenCalledWith(
      '/internal/digital_experience/applications/shop%2Fweb/report/scorecard/pdf',
      {
        // The query holds only what is set: no kuery here.
        query: {
          start: '2026-11-09T00:00:00.000Z',
          end: '2026-11-16T00:00:00.000Z',
          environment: 'production',
          timeZone: 'Europe/Paris',
          filters: '!(filters)',
        },
        asResponse: true,
        rawResponse: true,
      }
    );
    expect(downloadBlob).toHaveBeenCalledWith(blob, 'scorecard-shop.pdf');
    expect(addError).not.toHaveBeenCalled();
    expect(result.current.isDownloading).toBe(false);
  });

  it('names the file itself when the response does not', async () => {
    fetch.mockResolvedValue(pdfResponse({}));
    const { result } = renderHook(() => useDownloadScorecardPdf('shop'));

    await act(async () => {
      await result.current.download();
    });

    expect(downloadBlob).toHaveBeenCalledWith(expect.any(Blob), 'digital-experience-scorecard.pdf');
  });

  it('shows an error instead of failing silently', async () => {
    fetch.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useDownloadScorecardPdf('shop'));

    await act(async () => {
      await result.current.download();
    });

    expect(downloadBlob).not.toHaveBeenCalled();
    expect(addError).toHaveBeenCalledWith(expect.objectContaining({ message: 'boom' }), {
      title: 'Could not download the scorecard PDF',
    });
    expect(result.current.isDownloading).toBe(false);
  });

  it('is downloading until the PDF is saved', async () => {
    let resolveFetch: (value: unknown) => void = () => {};
    fetch.mockReturnValue(new Promise((resolve) => (resolveFetch = resolve)));
    const { result } = renderHook(() => useDownloadScorecardPdf('shop'));

    let download: Promise<void> = Promise.resolve();
    act(() => {
      download = result.current.download();
    });
    expect(result.current.isDownloading).toBe(true);

    await act(async () => {
      resolveFetch(pdfResponse({}));
      await download;
    });
    expect(result.current.isDownloading).toBe(false);
  });
});
