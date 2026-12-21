/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { HttpSetup } from '@kbn/core/public';
import { createRepositoryClient } from '@kbn/server-route-repository-client';
import type { EpisodeDetailsExtensionProps } from '@kbn/alerting-v2-plugin/public';
import { DigitalExperienceEpisodeDetails } from './episode_details';

jest.mock('@kbn/server-route-repository-client');

const http = { basePath: { serverBasePath: '/kbn' } } as unknown as HttpSetup;
const episode = { 'episode.id': 'ep-1' } as EpisodeDetailsExtensionProps['episode'];
const rule = {} as EpisodeDetailsExtensionProps['rule'];

const ALERT = {
  episodeId: 'ep-1',
  viewUrl: '/s/obs/app/digital_experience/otel-shop?rangeFrom=1&rangeTo=2',
  sampleSessions: [
    {
      sessionId: 'sess-replay-1234',
      hasReplay: true,
      sessionUrl: '/s/obs/app/digital_experience/otel-shop/sessions/sess-replay-1234',
      replayUrl: '/s/obs/app/digital_experience/otel-shop/sessions/sess-replay-1234?focus=replay',
    },
    {
      sessionId: 'sess-plain-5678',
      hasReplay: false,
      sessionUrl: '/s/obs/app/digital_experience/otel-shop/sessions/sess-plain-5678',
    },
  ],
};

const renderDetails = () =>
  render(<DigitalExperienceEpisodeDetails http={http} episode={episode} rule={rule} />, {
    wrapper: ({ children }) => (
      <I18nProvider>
        <EuiProvider>{children}</EuiProvider>
      </I18nProvider>
    ),
  });

describe('DigitalExperienceEpisodeDetails', () => {
  const fetch = jest.fn();

  beforeEach(() => {
    fetch.mockReset();
    jest.mocked(createRepositoryClient).mockReturnValue({ fetch } as never);
  });

  it('links to the view of the alert and its sample sessions with their replays', async () => {
    fetch.mockResolvedValue({ available: true, alerts: [ALERT], countsByServiceName: {} });

    renderDetails();

    expect(await screen.findByTestId('digitalExperienceEpisodeOpenView')).toHaveAttribute(
      'href',
      '/kbn/s/obs/app/digital_experience/otel-shop?rangeFrom=1&rangeTo=2'
    );
    expect(screen.getAllByTestId('digitalExperienceEpisodeSampleSessionLink')).toHaveLength(2);
    expect(screen.getByTestId('digitalExperienceEpisodeSampleReplayLink')).toHaveAttribute(
      'href',
      '/kbn/s/obs/app/digital_experience/otel-shop/sessions/sess-replay-1234?focus=replay'
    );
    expect(fetch).toHaveBeenCalledWith(
      'GET /internal/digital_experience/alerts/active',
      expect.objectContaining({ params: { query: { episodeId: 'ep-1' } } })
    );
  });

  it('shows nothing when the episode is not found', async () => {
    fetch.mockResolvedValue({ available: true, alerts: [], countsByServiceName: {} });

    const { container } = renderDetails();

    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing when the details cannot be loaded', async () => {
    fetch.mockRejectedValue(new Error('boom'));

    const { container } = renderDetails();

    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
