/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Router } from '@kbn/shared-ux-router';
import { createMemoryHistory } from 'history';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { InvestigationCardActions } from './investigation_card_actions';

const mockHttp = { get: jest.fn(), put: jest.fn() };
const mockToasts = { addSuccess: jest.fn(), addWarning: jest.fn(), addDanger: jest.fn() };

// Kept apart from investigation_card_actions.test.tsx, which stubs the plugin module wholesale.
// A close that needs no reason skips the modal; that path is covered by the plugin's own tests.
// Only the permission and chat hooks are replaced: the close modal, its preview request and the
// status mutation are the plugin's real ones, so this covers what the card test's stub cannot.
jest.mock('@kbn/agentic-investigations-plugin/public', () => ({
  ...jest.requireActual('@kbn/agentic-investigations-plugin/public'),
  useCanManageInvestigations: () => true,
  useOpenInChat: () => ({ getChatHref: () => '/chat', openChat: jest.fn() }),
}));

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: { capabilities: { agentBuilder: { isAdmin: false } } },
      http: mockHttp,
      notifications: { toasts: mockToasts },
    },
  }),
}));

const investigation: InvestigationSummary = {
  id: 'investigation-1',
  title: 'Checkout failures',
  created_at: '2026-01-01T00:00:00.000Z',
  agent_id: 'agent-1',
  metadata: { status: 'open' },
  subjects: [],
} as unknown as InvestigationSummary;

const previewResponse = {
  pending_proposal_count: 1,
  pending_proposals: [{ id: 'proposal-1', action_name: 'Restart the pod' }],
  requires_discard_reason: true,
  running_proposal_count: 0,
};

const renderCard = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <KibanaContextProvider services={{ http: mockHttp, notifications: { toasts: mockToasts } }}>
        <I18nProvider>
          <EuiProvider>
            <Router history={createMemoryHistory()}>
              <InvestigationCardActions investigation={investigation} />
            </Router>
          </EuiProvider>
        </I18nProvider>
      </KibanaContextProvider>
    </QueryClientProvider>
  );

const clickClose = () => {
  fireEvent.click(screen.getByTestId('nightshiftInvestigationCardActions'));
  fireEvent.click(screen.getByTestId('nightshiftInvestigationCardClose'));
};

describe('InvestigationCardActions with the real close modal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('asks for a dismiss reason, and closes nothing yet, when a pending proposal needs one', async () => {
    mockHttp.get.mockResolvedValue(previewResponse);
    renderCard();

    clickClose();

    expect(await screen.findByTestId('closeInvestigationDismissReasonSelect')).toBeInTheDocument();
    expect(screen.getByTestId('closeInvestigationProposalsList')).toHaveTextContent(
      'Restart the pod'
    );
    expect(mockHttp.put).not.toHaveBeenCalled();
  });
});
