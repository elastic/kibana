/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { runEsqlAsyncSearch } from '../../utils/run_esql_async_search';
import {
  createMockServices,
  createQueryClientWrapper,
  createTestQueryClient,
} from '../../hooks/test_utils';
import { AlertEpisodeTimelineHeatmapsSection } from './timeline_heatmaps_section';

jest.mock('../../utils/run_esql_async_search');

// Mock the heavy chart building blocks since the section dynamically imports them.
jest.mock('./episode_alert_timeline', () => ({
  AlertEpisodeAlertTimeline: ({ eventRows }: { eventRows: unknown[] }) => {
    const [isSelected, setIsSelected] = React.useState(false);
    return (
      <div data-test-subj="alertingV2EpisodeAlertTimelineMock">
        {eventRows.length}
        <button
          type="button"
          data-test-subj="alertingV2EpisodeAlertTimelineMockSelect"
          onClick={() => setIsSelected(true)}
        />
        {isSelected && <span data-test-subj="alertingV2EpisodeAlertTimelineMockSelection" />}
      </div>
    );
  },
}));

const runEsqlAsyncSearchMock = jest.mocked(runEsqlAsyncSearch);

const mockServices = createMockServices();

const queryClient = createTestQueryClient();
const wrapper = createQueryClientWrapper(queryClient);

describe('AlertEpisodeTimelineHeatmapsSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    queryClient.clear();
  });

  it('passes all episode events to the combined alert timeline', async () => {
    runEsqlAsyncSearchMock.mockResolvedValue({
      columns: [
        { name: '@timestamp', type: 'date' },
        { name: 'episode.status', type: 'keyword' },
        { name: 'severity', type: 'keyword' },
      ],
      values: [['2024-01-01T00:00:00.000Z', 'active', 'high']],
    });

    render(
      <I18nProvider>
        <AlertEpisodeTimelineHeatmapsSection episodeId="ep-1" services={mockServices} />
      </I18nProvider>,
      { wrapper }
    );

    await waitFor(() =>
      expect(screen.getByTestId('alertingV2EpisodeTimelineHeatmapsSection')).toBeInTheDocument()
    );

    const panel = screen.getByTestId('alertingV2EpisodeTimelineHeatmapsSection');
    expect(panel).toContainElement(screen.getByTestId('alertingV2EpisodeAlertTimelineMock'));
    expect(screen.getByTestId('alertingV2EpisodeAlertTimelineMock')).toHaveTextContent('1');
  });

  it('renders the combined timeline when there are no supported severity events', async () => {
    runEsqlAsyncSearchMock.mockResolvedValue({
      columns: [
        { name: '@timestamp', type: 'date' },
        { name: 'episode.status', type: 'keyword' },
        { name: 'severity', type: 'keyword' },
      ],
      values: [['2024-01-01T00:00:00.000Z', 'active', null]],
    });

    render(
      <I18nProvider>
        <AlertEpisodeTimelineHeatmapsSection episodeId="ep-1" services={mockServices} />
      </I18nProvider>,
      { wrapper }
    );

    await waitFor(() =>
      expect(screen.getByTestId('alertingV2EpisodeAlertTimelineMock')).toBeInTheDocument()
    );
  });

  it('renders the loading state while events are loading', () => {
    runEsqlAsyncSearchMock.mockImplementation(() => new Promise(() => {}));

    render(
      <I18nProvider>
        <AlertEpisodeTimelineHeatmapsSection episodeId="ep-1" services={mockServices} />
      </I18nProvider>,
      { wrapper }
    );

    expect(
      screen
        .getByTestId('alertingV2EpisodeTimelineHeatmapsSectionLoading')
        .querySelector('.euiSkeletonRectangle')
    ).not.toBeNull();
  });

  it('resets the timeline selection when paging to another cached episode', async () => {
    runEsqlAsyncSearchMock.mockResolvedValue({
      columns: [
        { name: '@timestamp', type: 'date' },
        { name: 'episode.status', type: 'keyword' },
        { name: 'severity', type: 'keyword' },
      ],
      values: [['2024-01-01T00:00:00.000Z', 'active', 'high']],
    });
    const renderSection = (episodeId: string) => (
      <I18nProvider>
        <AlertEpisodeTimelineHeatmapsSection episodeId={episodeId} services={mockServices} />
      </I18nProvider>
    );

    const { rerender } = render(renderSection('ep-1'), { wrapper });
    await screen.findByTestId('alertingV2EpisodeAlertTimelineMock');
    rerender(renderSection('ep-2'));
    await screen.findByTestId('alertingV2EpisodeAlertTimelineMock');
    rerender(renderSection('ep-1'));

    screen.getByTestId('alertingV2EpisodeAlertTimelineMockSelect').click();
    await screen.findByTestId('alertingV2EpisodeAlertTimelineMockSelection');

    rerender(renderSection('ep-2'));

    expect(screen.getByTestId('alertingV2EpisodeAlertTimelineMock')).toBeInTheDocument();
    expect(
      screen.queryByTestId('alertingV2EpisodeAlertTimelineMockSelection')
    ).not.toBeInTheDocument();
  });

  it('renders an error state when events fail to load', async () => {
    runEsqlAsyncSearchMock.mockRejectedValue(new Error('boom'));

    render(
      <I18nProvider>
        <AlertEpisodeTimelineHeatmapsSection episodeId="ep-1" services={mockServices} />
      </I18nProvider>,
      { wrapper }
    );

    await waitFor(() =>
      expect(
        screen.getByTestId('alertingV2EpisodeTimelineHeatmapsSectionError')
      ).toBeInTheDocument()
    );
  });
});
