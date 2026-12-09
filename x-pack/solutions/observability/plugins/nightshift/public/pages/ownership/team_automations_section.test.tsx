/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { buildSuggestAutomationsPrompt } from '../automations/utils/suggest_automations_prompt';
import { TeamAutomationsSection } from './team_automations_section';

const mockAsk = jest.fn();
let mockAskAvailable = true;
let mockQuery: { data?: unknown; isLoading: boolean; isError: boolean };

jest.mock('../../data/automations/use_automations', () => ({
  useFetchAutomations: () => mockQuery,
}));
jest.mock('../knowledge/wiki/use_ask_nightshift', () => ({
  useAskNightshiftMessage: () => (mockAskAvailable ? mockAsk : undefined),
}));
jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        getUrlForApp: (app: string, { path }: { path: string }) => `/app/${app}${path}`,
        navigateToUrl: jest.fn(),
      },
    },
  }),
}));

const team = { name: 'SRE', slug: 'sre', status: 'accepted' };
const withTeams = (...lists: string[][]) => ({
  data: { automations: lists.map((teams) => ({ teams })).concat([{ teams: undefined as never }]) },
  isLoading: false,
  isError: false,
});

const renderSection = (props: Partial<React.ComponentProps<typeof TeamAutomationsSection>> = {}) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <TeamAutomationsSection team={team} canManage {...props} />
      </I18nProvider>
    </EuiProvider>
  );

beforeEach(() => {
  mockAsk.mockClear();
  mockAskAvailable = true;
  mockQuery = withTeams(['other']);
});

describe('TeamAutomationsSection', () => {
  it('says "1 automation" for one, matching the slug case-insensitively', () => {
    mockQuery = withTeams(['SRE', 'other'], ['other']);
    renderSection();
    expect(screen.getByTestId('nightshiftTeamAutomationsCount')).toHaveTextContent(
      '1 automation'
    );
    expect(screen.getByTestId('nightshiftTeamAutomationsCount')).not.toHaveTextContent(
      '1 automations'
    );
  });

  it('says "3 automations" and links to the Automations page for the team', () => {
    mockQuery = withTeams(['sre'], ['sre', 'x'], ['SRE']);
    renderSection({ team: { ...team, slug: 'sre' } });
    expect(screen.getByTestId('nightshiftTeamAutomationsCount')).toHaveTextContent(
      '3 automations'
    );
    expect(screen.getByTestId('nightshiftTeamAutomationsViewAll')).toHaveAttribute(
      'href',
      '/app/nightshift/automations?team=sre'
    );
    expect(screen.queryByTestId('nightshiftTeamAutomationsSuggest')).toBeNull();
  });

  it('with none, shows Suggest automations, which asks the agent with the team prompt', () => {
    renderSection();
    fireEvent.click(screen.getByTestId('nightshiftTeamAutomationsSuggest'));
    expect(mockAsk).toHaveBeenCalledWith(
      buildSuggestAutomationsPrompt({ teams: [{ name: 'SRE', slug: 'sre' }] })
    );
  });

  it('with none and no agent, or no manage permission, has no button', () => {
    mockAskAvailable = false;
    const { unmount } = renderSection();
    expect(screen.getByTestId('nightshiftTeamAutomationsNone')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftTeamAutomationsSuggest')).toBeNull();
    unmount();
    mockAskAvailable = true;
    renderSection({ canManage: false });
    expect(screen.queryByTestId('nightshiftTeamAutomationsSuggest')).toBeNull();
  });

  it('is hidden for a suggested team and when loading failed', () => {
    const { unmount } = renderSection({ team: { ...team, status: 'suggested' } });
    expect(screen.queryByTestId('nightshiftTeamAutomations')).toBeNull();
    unmount();
    mockQuery = { isLoading: false, isError: true };
    renderSection();
    expect(screen.queryByTestId('nightshiftTeamAutomations')).toBeNull();
  });

  it('shows a skeleton while loading', () => {
    mockQuery = { isLoading: true, isError: false };
    renderSection();
    expect(screen.getByTestId('nightshiftTeamAutomationsLoading')).toBeInTheDocument();
  });
});
