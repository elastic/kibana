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
import { useUsersWithEmail } from '../../../../../entity_analytics/components/ai_security/hooks/use_users_with_email';
import { mockAgentContext, mockAgentRow, mockRelatedRow } from '../mocks';
import { AttributionSection } from './attribution_section';
import { AI_AGENT_TEST_IDS } from '../test_ids';

jest.mock('../../../../use_flyout_api');
jest.mock('../../../../../entity_analytics/components/ai_security/hooks/use_users_with_email');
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
    jest.mocked(useUsersWithEmail).mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof useUsersWithEmail>);
  });

  it('shows who is behind the agent, and leaves the machines to their own section', () => {
    renderSection();
    expect(screen.getByTestId(PANEL)).toHaveTextContent(/Attribution.*Requester/);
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

  it("shows the person's group risk beside the agent's, and the rule that linked them", () => {
    renderSection({
      ...mockAgentContext,
      agent: { ...mockAgentRow, riskScore: 68.4, riskLevel: 'High' },
    });
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.personRisk)).toHaveTextContent('41 (Moderate)');
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.agentRisk)).toHaveTextContent('68 (High)');
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.linkLine)).toHaveTextContent(
      'Authenticated by the vendor · Linked by the email rule (email_exact_match)'
    );
    expect(screen.queryByTestId(AI_AGENT_TEST_IDS.usersWithEmail)).not.toBeInTheDocument();
  });

  it('says plainly when the account has a row and no person', () => {
    renderSection({
      ...mockAgentContext,
      people: [
        {
          ...mockAgentContext.people[0],
          primary: undefined,
          rows: [],
          watchlistIds: [],
        },
      ],
    });
    const person = screen.getByTestId(AI_AGENT_TEST_IDS.person);
    expect(person).toHaveTextContent('avery.quinn@example.com');
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.linkLine)).toHaveTextContent(
      'Not linked to a person'
    );
    expect(screen.queryByTestId(AI_AGENT_TEST_IDS.personRisk)).not.toBeInTheDocument();
  });

  it('says the owner has no source yet', () => {
    renderSection();
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.person)).toHaveTextContent('OwnerNo source yet');
  });

  describe('where the store has no row for the account (Defend only)', () => {
    const defendOnly = {
      ...mockAgentContext,
      people: [
        {
          email: 'avery.quinn@example.com',
          accountId: 'user:avery.quinn@example.com@claude_code',
          rows: [],
          watchlistIds: [],
        },
      ],
    };
    const person = (id: string, name: string) =>
      mockRelatedRow({
        entityId: id,
        engineType: 'user',
        fullName: name,
        namespace: 'okta',
        riskScore: 12,
        riskLevel: 'Low',
        watchlistIds: ['departing-employees'],
      });

    it('shows the email and that Elastic Defend reported it, with the match for one user', () => {
      jest.mocked(useUsersWithEmail).mockReturnValue({
        data: [{ target: person('user:a@okta', 'Avery Quinn'), matchedIds: ['user:a@okta'] }],
        isLoading: false,
        isError: false,
      } as unknown as ReturnType<typeof useUsersWithEmail>);
      renderSection(defendOnly);
      expect(screen.getByTestId(AI_AGENT_TEST_IDS.person)).toHaveTextContent(
        'avery.quinn@example.com'
      );
      expect(screen.getByTestId(AI_AGENT_TEST_IDS.linkLine)).toHaveTextContent(
        'Reported by Elastic Defend'
      );
      const section = screen.getByTestId(AI_AGENT_TEST_IDS.usersWithEmail);
      expect(section).toHaveTextContent('Users with this email');
      expect(section).toHaveTextContent(
        'Matched by email when you opened this. Not linked in Entity Store.'
      );
      const rows = screen.getAllByTestId(AI_AGENT_TEST_IDS.usersWithEmailRow);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toHaveTextContent('Avery Quinn');
      expect(rows[0]).toHaveTextContent('okta');
      expect(rows[0]).toHaveTextContent('Departing Employees');
      expect(rows[0]).toHaveTextContent('12 (Low)');
      // Display only: no person risk, and the person is not the agent's person.
      expect(screen.queryByTestId(AI_AGENT_TEST_IDS.personRisk)).not.toBeInTheDocument();
      fireEvent.click(screen.getByText('Avery Quinn'));
      expect(flyoutApi.openEntityDetailsAsChild).toHaveBeenCalledWith(
        expect.objectContaining({ entityId: 'user:a@okta' })
      );
    });

    it('says so when no user has the email', () => {
      renderSection(defendOnly);
      expect(screen.getByTestId(AI_AGENT_TEST_IDS.usersWithEmail)).toHaveTextContent(
        'No user has this email.'
      );
      expect(screen.queryByTestId(AI_AGENT_TEST_IDS.usersWithEmailRow)).not.toBeInTheDocument();
    });

    it('lists every person when two match, and picks none', () => {
      jest.mocked(useUsersWithEmail).mockReturnValue({
        data: [
          { target: person('user:Avery@okta', 'Avery Quinn'), matchedIds: ['user:Avery@okta'] },
          { target: person('user:avery@okta', 'Avery Q.'), matchedIds: ['user:avery@okta'] },
        ],
        isLoading: false,
        isError: false,
      } as unknown as ReturnType<typeof useUsersWithEmail>);
      renderSection(defendOnly);
      expect(screen.getAllByTestId(AI_AGENT_TEST_IDS.usersWithEmailRow)).toHaveLength(2);
      expect(screen.getByTestId(AI_AGENT_TEST_IDS.usersWithEmail)).toHaveTextContent(
        'More than one user has this email, so none is picked.'
      );
      // Neither is shown as the agent's person.
      expect(screen.getByTestId(AI_AGENT_TEST_IDS.person)).not.toHaveTextContent("Person's risk");
    });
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
      'No requester'
    );
    expect(screen.queryByTestId(AI_AGENT_TEST_IDS.sharedAccountLink)).not.toBeInTheDocument();
  });
});
