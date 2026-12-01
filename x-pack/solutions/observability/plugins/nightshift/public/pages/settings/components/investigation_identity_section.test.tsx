/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { InvestigationIdentitySection } from './investigation_identity_section';
import { useDeveloperMode } from '../../../hooks/use_developer_mode';

jest.mock('../../../hooks/use_developer_mode');
const mockUseDeveloperMode = useDeveloperMode as jest.MockedFunction<typeof useDeveloperMode>;

let mockStatus: {
  isLoading: boolean;
  data?: Record<string, unknown>;
  error?: Error;
  refetch?: () => void;
};

const mockRepair = jest.fn();
let mockRepairIsError = false;
jest.mock('../../../data/service_accounts/use_investigator_service_account', () => ({
  ...jest.requireActual('../../../data/service_accounts/use_investigator_service_account'),
  useInvestigatorServiceAccount: () => mockStatus,
  useRepairFailureSweep: () => ({
    mutate: mockRepair,
    isLoading: false,
    isError: mockRepairIsError,
  }),
}));

let mockCanManage = true;
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        capabilities: {
          nightshift: { show: true, manage: mockCanManage, configure: mockCanManage },
        },
      },
    },
  }),
}));

const HEALTHY_SWEEP = {
  workflowId: 'system-nightshift-investigation-failure-sweep-default',
  installed: true,
  enabled: true,
  healthy: true,
};

const status = (overrides: Record<string, unknown> = {}) => ({
  isLoading: false,
  data: {
    serviceAccountsEnabled: true,
    // Serverless assigns opaque ids.
    serviceAccountId: 'uiam-agent-1',
    role: '_nightshift_agent',
    bound: true,
    serviceAccounts: [
      { kind: 'agent', name: 'nightshift_agent', id: 'uiam-agent-1', role: '_nightshift_agent' },
      {
        kind: 'automations',
        name: 'nightshift_automations',
        id: 'uiam-automations-2',
        role: '_nightshift_automations',
      },
    ],
    boundWorkflows: [],
    workflowId: 'system-nightshift-investigation-bound-default',
    installed: true,
    enabled: true,
    failureSweep: HEALTHY_SWEEP,
    ...overrides,
  },
});

const renderSection = () =>
  render(
    <I18nProvider>
      <InvestigationIdentitySection />
    </I18nProvider>
  );

describe('InvestigationIdentitySection', () => {
  beforeEach(() => {
    mockCanManage = true;
    mockRepairIsError = false;
    mockRepair.mockClear();
    mockUseDeveloperMode.mockReturnValue({
      isDeveloperMode: true,
      isSaving: false,
      setDeveloperMode: jest.fn(),
    });
  });

  it('hides the account details outside developer mode', () => {
    mockUseDeveloperMode.mockReturnValue({
      isDeveloperMode: false,
      isSaving: false,
      setDeveloperMode: jest.fn(),
    });
    mockStatus = status();
    renderSection();

    expect(screen.getByTestId('nightshiftServiceAccountOn')).toBeInTheDocument();
    const section = screen.getByTestId('nightshiftInvestigationIdentitySection');
    expect(section).not.toHaveTextContent('nightshift_agent');
    expect(section).not.toHaveTextContent('_nightshift_agent');
    expect(screen.queryByTestId('nightshiftServiceAccountOthers')).not.toBeInTheDocument();
  });

  it('shows the account Nightshift runs as, without a way to turn it off', () => {
    mockStatus = status();
    renderSection();

    expect(screen.getByTestId('nightshiftServiceAccountOn')).toBeInTheDocument();
    const section = screen.getByTestId('nightshiftInvestigationIdentitySection');
    expect(section).toHaveTextContent('nightshift_agent (uiam-agent-1)');
    expect(section).toHaveTextContent('_nightshift_agent');
    expect(screen.getByTestId('nightshiftServiceAccountOthers')).toHaveTextContent(
      'nightshift_automations (uiam-automations-2) · _nightshift_automations'
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('flags a space whose setup was removed', () => {
    mockStatus = status({ installed: false, enabled: null });
    renderSection();

    expect(screen.getByTestId('nightshiftServiceAccountOff')).toBeInTheDocument();
  });

  it('warns about a failure sweep that is not running and repairs it', () => {
    mockStatus = status({ failureSweep: { ...HEALTHY_SWEEP, healthy: false } });
    renderSection();

    expect(screen.getByTestId('nightshiftFailureSweepUnhealthy')).toHaveTextContent(
      'won’t be reported to Slack until the failure sweep is repaired'
    );
    screen.getByTestId('nightshiftFailureSweepRepair').click();
    expect(mockRepair).toHaveBeenCalledTimes(1);
  });

  it('keeps warning after a failed repair, even if the sweep now reads as healthy', () => {
    mockRepairIsError = true;
    mockStatus = status();
    renderSection();

    expect(screen.getByTestId('nightshiftFailureSweepUnhealthy')).toBeInTheDocument();
  });

  it('does not warn about a healthy failure sweep', () => {
    mockStatus = status();
    renderSection();

    expect(screen.queryByTestId('nightshiftFailureSweepUnhealthy')).not.toBeInTheDocument();
  });

  it('does not warn a user who cannot repair the failure sweep', () => {
    mockCanManage = false;
    mockStatus = status({ failureSweep: { ...HEALTHY_SWEEP, healthy: false } });
    renderSection();

    expect(screen.queryByTestId('nightshiftFailureSweepUnhealthy')).not.toBeInTheDocument();
  });

  it('does not warn about the failure sweep of a space that was never set up', () => {
    mockStatus = status({
      installed: false,
      enabled: null,
      bound: false,
      failureSweep: { ...HEALTHY_SWEEP, installed: false, enabled: null, healthy: false },
    });
    renderSection();

    expect(screen.queryByTestId('nightshiftFailureSweepUnhealthy')).not.toBeInTheDocument();
  });

  it('explains a failed status read and offers a retry', () => {
    const refetch = jest.fn();
    mockStatus = { isLoading: false, error: new Error('Forbidden'), refetch };
    renderSection();

    expect(screen.getByTestId('nightshiftServiceAccountError')).toHaveTextContent('Forbidden');
    screen.getByTestId('nightshiftServiceAccountRetry').click();
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
