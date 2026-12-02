/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { TestProviders } from '../../../../../common/mock';
import { useFlyoutApi } from '../../../../use_flyout_api';
import { createFlyoutApiMock } from '../../../../use_flyout_api.mock';
import type { AgentContext } from '../../../../../entity_analytics/components/ai_security/types';
import { mockAgentContext, mockAgentRow } from '../mocks';
import { AttributionSection } from './attribution_section';
import { AI_AGENT_TEST_IDS } from '../test_ids';

jest.mock('../../../../use_flyout_api');
jest.mock('../../../../../entity_analytics/api/hooks/use_get_watchlists', () => ({
  useGetWatchlists: jest.fn().mockReturnValue({
    data: [
      { id: 'departing-employees', name: 'Departing Employees', riskModifier: 1.5 },
      { id: 'privileged-users', name: 'Privileged Users', riskModifier: 1.5 },
    ],
  }),
}));
const PANEL = `${AI_AGENT_TEST_IDS.attribution}Panel`;

const renderSection = (
  context: AgentContext = mockAgentContext,
  { onShowRelatedAgents = jest.fn(), onShowGraph = jest.fn() } = {}
) =>
  render(
    <TestProviders>
      <AttributionSection
        context={context}
        scopeId="scope"
        onShowRelatedAgents={onShowRelatedAgents}
        onShowGraph={onShowGraph}
      />
    </TestProviders>
  );

describe('AttributionSection', () => {
  let flyoutApi: ReturnType<typeof createFlyoutApiMock>;

  beforeEach(() => {
    flyoutApi = createFlyoutApiMock();
    jest.mocked(useFlyoutApi).mockReturnValue(flyoutApi);
  });

  it('shows who is behind the agent, and leaves the machines to their own section', () => {
    renderSection();
    expect(screen.getByTestId(PANEL)).toHaveTextContent(/Attribution.*Signed in as/);
    expect(screen.getByTestId(PANEL)).not.toHaveTextContent('Runs as');
  });

  it('opens the Graph tab from the title', () => {
    const onShowGraph = jest.fn();
    renderSection(mockAgentContext, { onShowGraph });
    fireEvent.click(screen.getByTestId(`${AI_AGENT_TEST_IDS.attribution}TitleLink`));
    expect(onShowGraph).toHaveBeenCalled();
  });

  it('shows the person with a labelled watchlist row and one status line', () => {
    renderSection();
    const person = screen.getByTestId(AI_AGENT_TEST_IDS.person);
    expect(person).toHaveTextContent('Avery Quinn');
    expect(person).toHaveTextContent('avery.quinn@example.com');
    expect(person).toHaveTextContent('Watchlists');
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.personWatchlists)).toHaveTextContent(
      'Departing Employees'
    );
    expect(within(person).getByTestId(AI_AGENT_TEST_IDS.entityStatus)).toHaveTextContent('MFA off');
  });

  it('shows no watchlist row and no status for a healthy person', () => {
    renderSection({
      ...mockAgentContext,
      people: [
        {
          ...mockAgentContext.people[0],
          rows: [],
          watchlistIds: [],
        },
      ],
    });
    const person = screen.getByTestId(AI_AGENT_TEST_IDS.person);
    expect(person).not.toHaveTextContent('Watchlists');
    expect(within(person).queryByTestId(AI_AGENT_TEST_IDS.entityStatus)).not.toBeInTheDocument();
    expect(person).not.toHaveTextContent('MFA');
  });

  it("prefers the agent row's MFA and watchlists when the install has one person", () => {
    renderSection({
      ...mockAgentContext,
      agent: {
        ...mockAgentRow,
        storeContext: {
          personWatchlistIds: ['privileged-users'],
          personMfaEnabled: true,
          computedAt: '2026-11-26T10:00:00.000Z',
        },
      },
    });
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.personWatchlists)).toHaveTextContent(
      'Privileged Users'
    );
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.person)).not.toHaveTextContent('MFA off');
  });

  it('puts the last signed-in account first and the others on one line', () => {
    renderSection({
      ...mockAgentContext,
      people: [
        { email: 'jordan.blake@example.com', rows: [], watchlistIds: [] },
        ...mockAgentContext.people,
      ],
    });
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.person)).toHaveTextContent('Avery Quinn');
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.otherAccounts)).toHaveTextContent(
      'Also used jordan.blake@example.com'
    );
  });

  it('opens the person as a child flyout', () => {
    renderSection();
    fireEvent.click(screen.getByText('Avery Quinn'));
    expect(flyoutApi.openEntityDetailsAsChild).toHaveBeenCalledWith(
      expect.objectContaining({ engineType: 'user', entityId: 'user:avery.quinn@example.com@okta' })
    );
  });

  it('links the shared account line to the related agents', () => {
    const onShowRelatedAgents = jest.fn();
    renderSection(mockAgentContext, { onShowRelatedAgents });
    const link = screen.getByTestId(AI_AGENT_TEST_IDS.sharedAccountLink);
    expect(link).toHaveTextContent('Account also signed in on 1 other install');
    fireEvent.click(link);
    expect(onShowRelatedAgents).toHaveBeenCalled();
  });

  it('copes with an agent that never signed in', () => {
    renderSection({
      agent: { ...mockAgentRow, accountEmails: [] },
      people: [],
      otherAgentsOnHost: [],
      otherInstallsOnAccount: [],
    });
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.noSignedInAccount)).toHaveTextContent(
      'No signed-in account'
    );
    expect(screen.queryByTestId(AI_AGENT_TEST_IDS.sharedAccountLink)).not.toBeInTheDocument();
  });
});
