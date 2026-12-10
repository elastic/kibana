/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import React from 'react';
import { HomeRecommendations, ONBOARD_TEAM_PROMPT } from './home_recommendations';

const mockAsk = jest.fn();
let mockAskAvailable = true;
const mockNavigateToUrl = jest.fn();

jest.mock('../knowledge/wiki/use_ask_nightshift', () => ({
  useAskNightshiftMessage: () => (mockAskAvailable ? mockAsk : undefined),
}));
jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        getUrlForApp: (appId: string, { path }: { path: string }) => `/app/${appId}${path}`,
        navigateToUrl: mockNavigateToUrl,
      },
    },
  }),
}));

const renderCards = () =>
  render(
    <I18nProvider>
      <HomeRecommendations />
    </I18nProvider>
  );

describe('HomeRecommendations', () => {
  beforeEach(() => {
    mockAsk.mockClear();
    mockNavigateToUrl.mockClear();
    mockAskAvailable = true;
  });

  it('shows the four cards in order', () => {
    renderCards();
    const titles = screen
      .getAllByTestId(/^nightshiftHomeRecommendation-/)
      .map((card) => card.querySelector('strong')?.textContent);
    expect(titles).toEqual([
      'Automate investigations',
      'Automatically detect problems',
      'Onboard a team',
      'Add more connectors',
    ]);
    expect(screen.getByText('Up next')).toBeInTheDocument();
  });

  it('opens the agent with the onboarding prompt', () => {
    renderCards();
    fireEvent.click(screen.getByTestId('nightshiftHomeRecommendationButton-onboard'));
    fireEvent.click(screen.getByTestId('nightshiftAgentAction-talk'));
    expect(mockAsk).toHaveBeenCalledWith('Help me onboard a team');
    expect(ONBOARD_TEAM_PROMPT).toBe('Help me onboard a team');
  });

  it('keeps Onboard a team without an agent, with Talk disabled', () => {
    mockAskAvailable = false;
    renderCards();
    fireEvent.click(screen.getByTestId('nightshiftHomeRecommendationButton-onboard'));
    expect(screen.getByTestId('nightshiftAgentAction-talk')).toBeDisabled();
    expect(screen.getByTestId('nightshiftAgentAction-copy')).toBeEnabled();
  });

  it('links the other cards to their pages', () => {
    renderCards();
    expect(screen.getByTestId('nightshiftHomeRecommendationButton-automate')).toHaveAttribute(
      'href',
      '/app/nightshift/automations'
    );
    expect(screen.getByTestId('nightshiftHomeRecommendationButton-detect')).toHaveAttribute(
      'href',
      '/app/nightshift/detections/events'
    );
    fireEvent.click(screen.getByTestId('nightshiftHomeRecommendationButton-connectors'));
    expect(mockNavigateToUrl).toHaveBeenCalledWith('/app/nightshift/settings');
  });
});
