/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { AiSummary } from './ai_summary';
import type { AnomalyFlyoutCache } from './anomaly_flyout_cache';
import { AnomalyFlyoutCacheProvider, createAnomalyFlyoutCache } from './anomaly_flyout_cache';

const mockSummarizeAnomaly = jest.fn();
// The same api each render, as the real context gives.
const mockMlApi = { jobs: { summarizeAnomaly: mockSummarizeAnomaly } };

jest.mock('../../../application/contexts/kibana', () => ({
  useMlApi: () => mockMlApi,
}));

const renderIt = (cache?: AnomalyFlyoutCache, timestamp = 1000) =>
  render(
    <I18nProvider>
      <AnomalyFlyoutCacheProvider value={cache}>
        <AiSummary jobId="my-job" timestamp={timestamp} endTimestamp={5000} />
      </AnomalyFlyoutCacheProvider>
    </I18nProvider>
  );
const toggle = () => fireEvent.click(screen.getByRole('button', { name: /AI summary/ }));

describe('AiSummary', () => {
  beforeEach(() => mockSummarizeAnomaly.mockReset());

  it('does not ask AI until it is expanded', () => {
    renderIt();
    expect(mockSummarizeAnomaly).not.toHaveBeenCalled();
  });

  it('asks AI for the job and time range when expanded, and shows the summary', async () => {
    mockSummarizeAnomaly.mockResolvedValue({ summary: 'Durations were far above typical.' });
    renderIt();
    toggle();

    expect(mockSummarizeAnomaly).toHaveBeenCalledWith(
      { jobId: 'my-job', start: 1000, end: 5000 },
      expect.any(AbortSignal)
    );
    expect(await screen.findByText('Durations were far above typical.')).toBeInTheDocument();
  });

  it('asks only once, however many times it is expanded', async () => {
    mockSummarizeAnomaly.mockResolvedValue({ summary: 'Once.' });
    renderIt();
    toggle();
    await screen.findByText('Once.');
    toggle();
    toggle();
    expect(mockSummarizeAnomaly).toHaveBeenCalledTimes(1);
  });

  it('shows the error when the summary could not be generated', async () => {
    mockSummarizeAnomaly.mockRejectedValue(new Error('No AI connector available.'));
    renderIt();
    toggle();

    expect(await screen.findByTestId('mlDiscoverADAnomalyAiSummaryError')).toHaveTextContent(
      'No AI connector available.'
    );
  });

  describe('while the flyout is open', () => {
    it('shows the summary of an anomaly summarized before without asking AI again', async () => {
      mockSummarizeAnomaly.mockResolvedValue({ summary: 'Asked once.' });
      const cache = createAnomalyFlyoutCache();
      const { unmount } = renderIt(cache);
      toggle();
      await screen.findByText('Asked once.');
      unmount();

      renderIt(cache);
      toggle();

      expect(screen.getByText('Asked once.')).toBeInTheDocument();
      expect(mockSummarizeAnomaly).toHaveBeenCalledTimes(1);
    });

    it('asks AI about a different anomaly', async () => {
      mockSummarizeAnomaly.mockResolvedValue({ summary: 'A summary.' });
      const cache = createAnomalyFlyoutCache();
      const { unmount } = renderIt(cache);
      toggle();
      await screen.findByText('A summary.');
      unmount();

      renderIt(cache, 2000);
      toggle();

      expect(mockSummarizeAnomaly).toHaveBeenCalledTimes(2);
    });

    it('asks AI again when the summary could not be generated', async () => {
      mockSummarizeAnomaly.mockRejectedValueOnce(new Error('boom'));
      const cache = createAnomalyFlyoutCache();
      const { unmount } = renderIt(cache);
      toggle();
      await screen.findByText('boom');
      unmount();

      mockSummarizeAnomaly.mockResolvedValue({ summary: 'Second time.' });
      renderIt(cache);
      toggle();

      expect(await screen.findByText('Second time.')).toBeInTheDocument();
    });
  });
});
