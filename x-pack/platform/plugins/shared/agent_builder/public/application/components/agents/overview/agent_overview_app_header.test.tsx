/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { EuiProvider, copyToClipboard } from '@elastic/eui';
import { APP_HEADER_TEST_SUBJECTS } from '@kbn/app-header';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import { openAppMenuOverflow } from '@kbn/app-header/test_helpers';
import { AgentAccessControlMode, type AgentDefinition } from '@kbn/agent-builder-common';
import {
  AgentOverviewAppHeader,
  type AgentOverviewAppHeaderProps,
} from './agent_overview_app_header';

jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  copyToClipboard: jest.fn(() => true),
}));

jest.mock('../../../hooks/use_owner_profiles', () => ({
  useOwnerProfiles: () => new Map<string, string>(),
}));

const addSuccessToast = jest.fn();
jest.mock('../../../hooks/use_toasts', () => ({
  useToasts: () => ({ addSuccessToast, addErrorToast: jest.fn() }),
}));

const baseAgent: AgentDefinition = {
  id: 'agent-1',
  name: 'Support agent',
  description: 'Helps with support tickets.',
  type: 'chat',
  readonly: false,
  created_by: { username: 'alice' },
  created_at: '2026-01-01T00:00:00.000Z',
  updated_by: { username: 'bob' },
  updated_at: '2026-01-02T00:00:00.000Z',
  access_control: { access_mode: AgentAccessControlMode.Private, entries: [] },
  configuration: { tools: [] },
};

const renderHeader = (props: Partial<AgentOverviewAppHeaderProps> = {}) =>
  render(
    <EuiProvider>
      <IntlProvider locale="en">
        <MockAppHeaderProvider>
          <AgentOverviewAppHeader
            agent={baseAgent}
            docsUrl="https://docs.example/agents"
            canEditAgent
            onEditDetails={jest.fn()}
            canManageAccess
            onManageAccess={jest.fn()}
            {...props}
          />
        </MockAppHeaderProvider>
      </IntlProvider>
    </EuiProvider>
  );

describe('AgentOverviewAppHeader', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the agent name, authorship metadata, and access badge', () => {
    renderHeader();

    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent('Support agent');
    expect(screen.getByTestId('agentOverviewCreatedBy')).toHaveTextContent('Created by alice,');
    expect(screen.getByTestId('agentOverviewUpdatedBy')).toHaveTextContent('Updated by bob,');
    expect(screen.getByTestId('agentOverviewId')).toHaveTextContent('ID agent-1');
    expect(
      screen.getByTestId(
        `agentBuilderAgentsListAccessControlMode-${AgentAccessControlMode.Private}`
      )
    ).toHaveTextContent('Private');
  });

  it('shows a read-only badge for built-in agents', () => {
    renderHeader({ agent: { ...baseAgent, readonly: true } });

    expect(
      screen.getByTestId('agentBuilderAgentsListAccessControlModeBuiltInBadge')
    ).toHaveTextContent('Read-only');
  });

  it('runs the edit and manage access actions from the menu', async () => {
    const user = userEvent.setup();
    const onEditDetails = jest.fn();
    const onManageAccess = jest.fn();
    renderHeader({ onEditDetails, onManageAccess });

    await openAppMenuOverflow();
    await user.click(await screen.findByTestId('agentOverviewEditDetailsButton'));
    expect(onEditDetails).toHaveBeenCalledTimes(1);

    await openAppMenuOverflow();
    await user.click(await screen.findByTestId('agentOverviewManageAccessButton'));
    expect(onManageAccess).toHaveBeenCalledTimes(1);
  });

  it('hides edit and manage access when the user lacks permission', async () => {
    renderHeader({ canEditAgent: false, canManageAccess: false });

    await openAppMenuOverflow();
    expect(await screen.findByTestId('agentOverviewCopyId')).toBeInTheDocument();
    expect(screen.queryByTestId('agentOverviewEditDetailsButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('agentOverviewManageAccessButton')).not.toBeInTheDocument();
  });

  it('copies the agent ID and links to the docs', async () => {
    const user = userEvent.setup();
    renderHeader();

    await openAppMenuOverflow();
    expect(await screen.findByTestId(APP_HEADER_TEST_SUBJECTS.menuDocumentation)).toHaveAttribute(
      'href',
      'https://docs.example/agents'
    );
    await user.click(screen.getByTestId('agentOverviewCopyId'));

    expect(copyToClipboard).toHaveBeenCalledWith('agent-1');
    expect(addSuccessToast).toHaveBeenCalledWith({ title: 'Agent ID copied' });
  });
});
