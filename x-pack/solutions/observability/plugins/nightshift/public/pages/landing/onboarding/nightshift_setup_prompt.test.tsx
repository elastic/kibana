/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { NightshiftSetupPrompt } from './nightshift_setup_prompt';

const mockSetUpServiceAccount = jest.fn();
const mockStartSetup = jest.fn();
const mockEnsureAutomation = jest.fn();

jest.mock('./intro_banner_video', () => ({
  IntroBannerVideo: () => <div data-test-subj="introVideoStub" />,
}));

jest.mock('../../../data/service_accounts/use_investigator_service_account', () => ({
  useSetUpNightshiftServiceAccount: () => ({
    mutateAsync: mockSetUpServiceAccount,
    isLoading: false,
  }),
}));

let canManage = true;
let canConfigure = true;
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        capabilities: { nightshift: { show: true, manage: canManage, configure: canConfigure } },
      },
      notifications: { toasts: { addError: jest.fn() } },
      significantEvents: { significantEventsRepositoryClient: { fetch: mockStartSetup } },
      nightshiftInvestigations: { investigationsClient: { fetch: mockEnsureAutomation } },
    },
  }),
}));

const status = (overrides: Record<string, unknown> = {}) => ({
  serviceAccountsEnabled: true,
  canModifyBoundWorkflows: true,
  serviceAccountId: null,
  role: 'nightshift_agent',
  bound: false,
  serviceAccounts: [],
  boundWorkflows: [],
  workflowId: 'system-nightshift-investigation-bound-default',
  installed: false,
  enabled: null,
  ...overrides,
});

const onEnabled = jest.fn();

const renderPrompt = (overrides: Record<string, unknown> = {}) =>
  render(
    <I18nProvider>
      <QueryClientProvider client={new QueryClient()}>
        <NightshiftSetupPrompt status={status(overrides)} onEnabled={onEnabled} />
      </QueryClientProvider>
    </I18nProvider>
  );

describe('NightshiftSetupPrompt', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    canManage = true;
    canConfigure = true;
    mockSetUpServiceAccount.mockResolvedValue({});
    mockStartSetup.mockResolvedValue({ status: 'running' });
    mockEnsureAutomation.mockResolvedValue({ created: true, automationId: 'automation-1' });
  });

  it('pitches Nightshift with the intro video above the setup copy', () => {
    renderPrompt();

    expect(screen.getByTestId('introVideoStub')).toBeInTheDocument();
    expect(screen.getByRole('heading')).toHaveTextContent(
      'Elastic nightshift AI SRE co-worker helps you detect, investigate and resolve problems faster'
    );
  });

  it('enables Nightshift and starts the automatic setup in one click for a user with manage_security', async () => {
    renderPrompt();

    expect(screen.getByText('nightshift_agent')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftSetupPrivilegesLink')).toHaveAttribute('target', '_blank');
    fireEvent.click(screen.getByTestId('nightshiftSetUpServiceAccount'));

    await waitFor(() => expect(onEnabled).toHaveBeenCalledTimes(1));
    expect(mockSetUpServiceAccount).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(mockStartSetup).toHaveBeenCalledWith(
        'POST /internal/significant_events/nightshift_setup/_start',
        expect.anything()
      )
    );
    expect(mockEnsureAutomation).toHaveBeenCalledWith(
      'POST /internal/nightshift/automations/_ensure_default_significant_events',
      expect.anything()
    );
  });

  it('starts nothing else when the space could not be enabled', async () => {
    mockSetUpServiceAccount.mockRejectedValue(new Error('no privileges'));
    renderPrompt();

    fireEvent.click(screen.getByTestId('nightshiftSetUpServiceAccount'));

    await waitFor(() => expect(mockSetUpServiceAccount).toHaveBeenCalledTimes(1));
    // Lets the rejection settle before checking that nothing followed it.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(onEnabled).not.toHaveBeenCalled();
    expect(mockStartSetup).not.toHaveBeenCalled();
    expect(mockEnsureAutomation).not.toHaveBeenCalled();
  });

  it('tells users without manage_security to ask an administrator', () => {
    renderPrompt({ canModifyBoundWorkflows: false });

    const message = screen.getByTestId('nightshiftSetupAskAdmin');
    expect(message).toHaveTextContent('manage_security');
    expect(message).not.toHaveTextContent('Manage engines');
    expect(screen.getByTestId('nightshiftSetUpServiceAccount')).toBeDisabled();
  });

  it('tells Nightshift managers without Manage engines to ask an administrator', () => {
    canConfigure = false;
    renderPrompt();

    const message = screen.getByTestId('nightshiftSetupAskAdmin');
    expect(message).toHaveTextContent('Manage engines');
    expect(message).not.toHaveTextContent('manage_security');
    expect(screen.getByTestId('nightshiftSetUpServiceAccount')).toBeDisabled();
  });

  it('asks for a Nightshift administrator when the user cannot manage Nightshift', () => {
    canManage = false;
    canConfigure = false;
    renderPrompt();

    expect(screen.getByTestId('nightshiftSetupAskAdmin')).toHaveTextContent(
      'A nightshift administrator has to enable Elastic nightshift'
    );
    expect(screen.getByTestId('nightshiftSetUpServiceAccount')).toBeDisabled();
  });

  it('explains the missing setting when service accounts are turned off', () => {
    renderPrompt({ serviceAccountsEnabled: false });

    expect(screen.getByTestId('nightshiftSetupServiceAccountsOff')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftSetUpServiceAccount')).toBeDisabled();
  });
});
