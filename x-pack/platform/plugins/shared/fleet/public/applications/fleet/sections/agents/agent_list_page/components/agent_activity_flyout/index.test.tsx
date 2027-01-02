/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent } from '@testing-library/react';

// eslint-disable-next-line @kbn/eslint/module_migration
import { IntlProvider } from 'react-intl';

import type { TestRenderer } from '../../../../../../../mock';
import { createFleetTestRendererMock } from '../../../../../../../mock';

import { useActionStatus } from '../../hooks';
import { useGetAgentPolicies, useAuthz } from '../../../../../hooks';

import { AgentActivityFlyout } from '.';

jest.mock('../../hooks');
jest.mock('../../../../../../../hooks/use_request/agent_policy');
jest.mock('../../../../../../../hooks/use_authz');

jest.mock('@kbn/shared-ux-link-redirect-app', () => ({
  RedirectAppLinks: ({ children }: { children: React.ReactNode }) => children,
}));

const mockUseActionStatus = useActionStatus as jest.Mock;
const mockUseGetAgentPolicies = useGetAgentPolicies as jest.Mock;

const mockedUseAuthz = useAuthz as jest.Mock;

jest.mock('@kbn/logs-shared-plugin/common', () => {
  const originalModule = jest.requireActual('@kbn/logs-shared-plugin/common');
  return {
    ...originalModule,
    getLogsLocatorFromUrlService: jest
      .fn()
      .mockReturnValue({ getRedirectUrl: jest.fn(() => 'https://discover-redirect-url') }),
  };
});

describe('AgentActivityFlyout', () => {
  const mockOnClose = jest.fn();
  const mockOnAbortSuccess = jest.fn();
  const mockAbortUpgrade = jest.fn();
  const mockAbortUnenroll = jest.fn();
  const mockAbortUninstall = jest.fn();
  const mockSetSearch = jest.fn();
  const mockSetSelectedStatus = jest.fn();
  const mockOpenManageAutoUpgradeModal = jest.fn();

  const component = (refreshAgentActivity: boolean = false) => (
    <IntlProvider timeZone="UTC" locale="en">
      <AgentActivityFlyout
        onClose={mockOnClose}
        onAbortSuccess={mockOnAbortSuccess}
        refreshAgentActivity={refreshAgentActivity}
        setSearch={mockSetSearch}
        setSelectedStatus={mockSetSelectedStatus}
        openManageAutoUpgradeModal={mockOpenManageAutoUpgradeModal}
      />
    </IntlProvider>
  );
  let testRenderer: TestRenderer;
  beforeEach(() => {
    testRenderer = createFleetTestRendererMock();
    mockOnClose.mockReset();
    mockOnAbortSuccess.mockReset();
    mockAbortUpgrade.mockReset();
    mockUseActionStatus.mockReset();
    mockSetSearch.mockReset();
    mockSetSelectedStatus.mockReset();
    mockUseGetAgentPolicies.mockReturnValue({
      data: {
        items: [
          { id: 'Policy1', name: 'Policy 1' },
          { id: 'Policy2', name: 'Policy 2' },
        ],
      },
    });

    mockedUseAuthz.mockReturnValue({
      fleet: {
        readAgents: true,
        allAgents: true,
      },
      integrations: {},
    } as any);
  });

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2022-09-15T10:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should render a loader while actions are loading and then render actions', async () => {
    const mockActionStatuses = [
      {
        actionId: 'action2',
        nbAgentsActionCreated: 5,
        nbAgentsAck: 0,
        version: '8.5.0',
        startTime: '2022-09-15T10:00:00.000Z',
        type: 'UPGRADE',
        nbAgentsActioned: 5,
        status: 'IN_PROGRESS',
        expiration: '2099-09-16T10:00:00.000Z',
        creationTime: '2022-09-15T10:00:00.000Z',
        nbAgentsFailed: 0,
        hasRolloutPeriod: true,
      },
    ];
    mockUseActionStatus.mockReturnValue({
      currentActions: mockActionStatuses,
      abortUpgrade: mockAbortUpgrade,
      abortUnenroll: mockAbortUnenroll,
      isFirstLoading: true,
    });

    const result = testRenderer.render(component());

    expect(result.getByText('Agent activity')).toBeInTheDocument();
    expect(result.queryByTestId('loading')).toBeInTheDocument();
    expect(result.queryByTestId('upgradeInProgressTitle')).not.toBeInTheDocument();
    mockUseActionStatus.mockReturnValue({
      currentActions: mockActionStatuses,
      abortUpgrade: mockAbortUpgrade,
      abortUnenroll: mockAbortUnenroll,
      isFirstLoading: false,
    });
    result.rerender(component());
    expect(result.queryByTestId('loading')).not.toBeInTheDocument();
    expect(result.queryByTestId('upgradeInProgressTitle')).toBeInTheDocument();
  });

  it('should render an empty state after loading if there are no actions', () => {
    mockUseActionStatus.mockReturnValue({
      currentActions: [],
      abortUpgrade: mockAbortUpgrade,
      isFirstLoading: false,
    });
    const result = testRenderer.render(component());

    expect(result.queryByText('No activity to display')).toBeInTheDocument();
  });

  it('should render agent activity for in progress upgrade', async () => {
    const mockActionStatuses = [
      {
        actionId: 'action2',
        nbAgentsActionCreated: 5,
        nbAgentsAck: 0,
        version: '8.5.0',
        startTime: '2022-09-15T10:00:00.000Z',
        type: 'UPGRADE',
        nbAgentsActioned: 5,
        status: 'IN_PROGRESS',
        expiration: '2099-09-16T10:00:00.000Z',
        creationTime: '2022-09-15T10:00:00.000Z',
        nbAgentsFailed: 0,
        hasRolloutPeriod: true,
      },
    ];
    mockUseActionStatus.mockReturnValue({
      currentActions: mockActionStatuses,
      abortUpgrade: mockAbortUpgrade,
      abortUnenroll: mockAbortUnenroll,
      isFirstLoading: false,
    });
    const result = testRenderer.render(component());

    expect(result.getByText('Agent activity')).toBeInTheDocument();

    expect(
      result.container.querySelector('[data-test-subj="upgradeInProgressTitle"]')!.textContent
    ).toEqual('Upgrading 5 agents to version 8.5.0');
    // compare without whitespace, &nbsp; doesn't match
    expect(
      result.container
        .querySelector('[data-test-subj="upgradeInProgressDescription"]')!
        .textContent?.replace(/\s/g, '')
    ).toContain('Started on Sep 15, 2022 10:00 AM.'.replace(/\s/g, ''));

    act(() => {
      fireEvent.click(result.getByText('Cancel'));
    });

    expect(mockAbortUpgrade).toHaveBeenCalled();
  });

  it('should not render cancel button if the upgrade is set to happen immediately', () => {
    const mockActionStatuses = [
      {
        actionId: 'action2',
        nbAgentsActionCreated: 5,
        nbAgentsAck: 0,
        version: '8.5.0',
        startTime: '2022-09-15T10:00:00.000Z',
        type: 'UPGRADE',
        nbAgentsActioned: 5,
        status: 'IN_PROGRESS',
        expiration: '2099-09-16T10:00:00.000Z',
        creationTime: '2022-09-15T10:00:00.000Z',
        nbAgentsFailed: 0,
        hasRolloutPeriod: false,
      },
    ];
    mockUseActionStatus.mockReturnValue({
      currentActions: mockActionStatuses,
      abortUpgrade: mockAbortUpgrade,
      abortUnenroll: mockAbortUnenroll,
      isFirstLoading: false,
    });
    const result = testRenderer.render(component());

    expect(result.getByText('Agent activity')).toBeInTheDocument();

    expect(
      result.container.querySelector('[data-test-subj="upgradeInProgressTitle"]')!.textContent
    ).toEqual('Upgrading 5 agents to version 8.5.0');
    // compare without whitespace, &nbsp; doesn't match
    expect(
      result.container
        .querySelector('[data-test-subj="upgradeInProgressDescription"]')!
        .textContent?.replace(/\s/g, '')
    ).toContain('Started on Sep 15, 2022 10:00 AM.'.replace(/\s/g, ''));

    expect(result.queryByText('Cancel')).not.toBeInTheDocument();
  });

  it('should render agent activity for scheduled upgrade', () => {
    const mockActionStatuses = [
      {
        actionId: 'action2',
        nbAgentsActionCreated: 5,
        nbAgentsAck: 0,
        version: '8.5.0',
        startTime: '2022-09-16T10:00:00.000Z',
        type: 'UPGRADE',
        nbAgentsActioned: 5,
        status: 'IN_PROGRESS',
        expiration: '2099-09-17T10:00:00.000Z',
        creationTime: '2022-09-15T10:00:00.000Z',
        nbAgentsFailed: 0,
      },
    ];
    mockUseActionStatus.mockReturnValue({
      currentActions: mockActionStatuses,
      abortUpgrade: mockAbortUpgrade,
      abortUnenroll: mockAbortUnenroll,
      isFirstLoading: false,
    });
    const result = testRenderer.render(component());

    expect(result.getByText('Agent activity')).toBeInTheDocument();

    expect(
      result.container.querySelector('[data-test-subj="upgradeInProgressTitle"]')!.textContent
    ).toEqual('5 agents scheduled to upgrade to version 8.5.0');
    expect(
      result.container
        .querySelector('[data-test-subj="upgradeInProgressDescription"]')!
        .textContent?.replace(/\s/g, '')
    ).toContain('Scheduled for Sep 16, 2022 10:00 AM.'.replace(/\s/g, ''));

    act(() => {
      fireEvent.click(result.getByText('Cancel'));
    });

    expect(mockAbortUpgrade).toHaveBeenCalled();
  });

  it('should render agent activity for complete upgrade', () => {
    const mockActionStatuses = [
      {
        actionId: 'action3',
        nbAgentsActionCreated: 2,
        nbAgentsAck: 2,
        type: 'UPGRADE',
        nbAgentsActioned: 2,
        status: 'COMPLETE',
        expiration: '2099-09-16T10:00:00.000Z',
        creationTime: '2022-09-15T10:00:00.000Z',
        nbAgentsFailed: 0,
        completionTime: '2022-09-15T12:00:00.000Z',
      },
    ];
    mockUseActionStatus.mockReturnValue({
      currentActions: mockActionStatuses,
      abortUpgrade: mockAbortUpgrade,
      abortUnenroll: mockAbortUnenroll,
      isFirstLoading: false,
    });
    const result = testRenderer.render(component());

    expect(result.container.querySelector('[data-test-subj="statusTitle"]')!.textContent).toEqual(
      '2 agents upgraded'
    );
    expect(
      result.container
        .querySelector('[data-test-subj="statusDescription"]')!
        .textContent?.replace(/\s/g, '')
    ).toContain('Completed Sep 15, 2022 12:00 PM'.replace(/\s/g, ''));
  });

  it('should render agent activity for rollout passed upgrade', () => {
    const mockActionStatuses = [
      {
        actionId: 'action3',
        nbAgentsActionCreated: 2,
        nbAgentsAck: 1,
        type: 'UPGRADE',
        nbAgentsActioned: 2,
        status: 'ROLLOUT_PASSED',
        creationTime: '2022-09-15T10:00:00.000Z',
        nbAgentsFailed: 0,
        completionTime: '2022-09-15T12:00:00.000Z',
      },
    ];
    mockUseActionStatus.mockReturnValue({
      currentActions: mockActionStatuses,
      abortUpgrade: mockAbortUpgrade,
      abortUnenroll: mockAbortUnenroll,
      isFirstLoading: false,
    });
    const result = testRenderer.render(component());

    expect(result.container.querySelector('[data-test-subj="statusTitle"]')!.textContent).toEqual(
      '1 of 2 agents upgraded, 1 agent(s) offline during the rollout period'
    );
    expect(
      result.container
        .querySelector('[data-test-subj="statusDescription"]')!
        .textContent?.replace(/\s/g, '')
    ).toContain('Completed Sep 15, 2022 12:00 PM'.replace(/\s/g, ''));
  });

  it('should render agent activity for rollout passed upgrade with failed', () => {
    const mockActionStatuses = [
      {
        actionId: 'action3',
        nbAgentsActionCreated: 2,
        nbAgentsAck: 1,
        type: 'UPGRADE',
        nbAgentsActioned: 2,
        status: 'ROLLOUT_PASSED',
        creationTime: '2022-09-15T10:00:00.000Z',
        nbAgentsFailed: 1,
        completionTime: '2022-09-15T12:00:00.000Z',
      },
    ];
    mockUseActionStatus.mockReturnValue({
      currentActions: mockActionStatuses,
      abortUpgrade: mockAbortUpgrade,
      abortUnenroll: mockAbortUnenroll,
      isFirstLoading: false,
    });
    const result = testRenderer.render(component());

    expect(result.container.querySelector('[data-test-subj="statusTitle"]')!.textContent).toEqual(
      '1 of 2 agents upgraded, 1 agent(s) offline during the rollout period'
    );
    expect(
      result.container
        .querySelector('[data-test-subj="statusDescription"]')!
        .textContent?.replace(/\s/g, '')
    ).toContain(
      'A problem occurred during this operation. Started on Sep 15, 2022 10:00 AM.'.replace(
        /\s/g,
        ''
      )
    );
  });

  it('should render agent activity for expired unenroll', () => {
    const mockActionStatuses = [
      {
        actionId: 'action4',
        nbAgentsActionCreated: 3,
        nbAgentsAck: 0,
        type: 'UNENROLL',
        nbAgentsActioned: 3,
        status: 'EXPIRED',
        expiration: '2022-09-14T10:00:00.000Z',
        creationTime: '2022-09-15T10:00:00.000Z',
        nbAgentsFailed: 0,
      },
    ];
    mockUseActionStatus.mockReturnValue({
      currentActions: mockActionStatuses,
      abortUpgrade: mockAbortUpgrade,
      abortUnenroll: mockAbortUnenroll,
      isFirstLoading: false,
    });
    const result = testRenderer.render(component());

    expect(result.container.querySelector('[data-test-subj="statusTitle"]')!.textContent).toEqual(
      'Agent unenrollment expired'
    );
    expect(
      result.container
        .querySelector('[data-test-subj="statusDescription"]')!
        .textContent?.replace(/\s/g, '')
    ).toContain('Expired on Sep 14, 2022 10:00 AM'.replace(/\s/g, ''));
  });

  it('should render agent activity for cancelled upgrade', () => {
    const mockActionStatuses = [
      {
        actionId: 'action5',
        nbAgentsActionCreated: 3,
        nbAgentsAck: 0,
        startTime: '2022-09-15T10:00:00.000Z',
        type: 'UPGRADE',
        nbAgentsActioned: 3,
        status: 'CANCELLED',
        expiration: '2099-09-16T10:00:00.000Z',
        creationTime: '2022-09-15T10:00:00.000Z',
        nbAgentsFailed: 0,
        cancellationTime: '2022-09-15T11:00:00.000Z',
      },
    ];
    mockUseActionStatus.mockReturnValue({
      currentActions: mockActionStatuses,
      abortUpgrade: mockAbortUpgrade,
      abortUnenroll: mockAbortUnenroll,
      isFirstLoading: false,
    });
    const result = testRenderer.render(component());

    expect(result.container.querySelector('[data-test-subj="statusTitle"]')!.textContent).toEqual(
      'Upgrade of 3 agents cancelled'
    );
    expect(
      result.container
        .querySelector('[data-test-subj="statusDescription"]')!
        .textContent?.replace(/\s/g, '')
    ).toContain('Cancelled on Sep 15, 2022 11:00 AM'.replace(/\s/g, ''));
  });

  it.each([
    {
      type: 'UPGRADE',
      nbAgentsActioned: 1,
      nbAgentsAck: 0,
      nbAgentsFailed: 0,
      title: 'Agent upgrade cancelled',
    },
    {
      type: 'UPGRADE',
      nbAgentsActioned: 2,
      nbAgentsAck: 0,
      nbAgentsFailed: 0,
      title: 'Upgrade of 2 agents cancelled',
    },
    {
      type: 'UNENROLL',
      nbAgentsActioned: 5,
      nbAgentsAck: 0,
      nbAgentsFailed: 0,
      title: 'Unenrollment of 5 agents cancelled',
    },
    {
      type: 'UNENROLL',
      nbAgentsActioned: 1,
      nbAgentsAck: 0,
      nbAgentsFailed: 0,
      title: 'Agent unenrollment cancelled',
    },
    {
      type: 'UPGRADE',
      nbAgentsActioned: 100,
      nbAgentsAck: 60,
      nbAgentsFailed: 0,
      title: 'Upgrade cancelled, 60 of 100 agents upgraded',
    },
    {
      type: 'UPGRADE',
      nbAgentsActioned: 1,
      nbAgentsAck: 1,
      nbAgentsFailed: 0,
      title: 'Upgrade cancelled, 1 of 1 agent upgraded',
    },
    {
      type: 'UPGRADE',
      nbAgentsActioned: 10,
      nbAgentsAck: 0,
      nbAgentsFailed: 2,
      title: 'Upgrade cancelled, 0 of 10 agents upgraded, 2 failed',
    },
    {
      type: 'UPGRADE',
      nbAgentsActioned: 10,
      nbAgentsAck: 4,
      nbAgentsFailed: 1,
      title: 'Upgrade cancelled, 4 of 10 agents upgraded, 1 failed',
    },
    {
      type: 'UPGRADE',
      nbAgentsActioned: 10,
      nbAgentsAck: -2,
      nbAgentsFailed: 2,
      title: 'Upgrade cancelled, 0 of 10 agents upgraded, 2 failed',
    },
    {
      type: 'UPGRADE',
      nbAgentsActioned: 10,
      nbAgentsAck: -2,
      nbAgentsFailed: 0,
      title: 'Upgrade of 10 agents cancelled',
    },
  ])(
    'should render the cancelled title for $nbAgentsActioned agent(s) of type $type with $nbAgentsAck acknowledged and $nbAgentsFailed failed',
    ({ type, nbAgentsActioned, nbAgentsAck, nbAgentsFailed, title }) => {
      mockUseActionStatus.mockReturnValue({
        currentActions: [
          {
            actionId: 'action5',
            nbAgentsActionCreated: nbAgentsActioned,
            nbAgentsAck,
            startTime: '2022-09-15T10:00:00.000Z',
            type,
            nbAgentsActioned,
            status: 'CANCELLED',
            expiration: '2099-09-16T10:00:00.000Z',
            creationTime: '2022-09-15T10:00:00.000Z',
            nbAgentsFailed,
            cancellationTime: '2022-09-15T11:00:00.000Z',
          },
        ],
        abortUpgrade: mockAbortUpgrade,
        abortUnenroll: mockAbortUnenroll,
        isFirstLoading: false,
      });
      const result = testRenderer.render(component());

      expect(result.container.querySelector('[data-test-subj="statusTitle"]')!.textContent).toEqual(
        title
      );
    }
  );

  it('should render agent activity for failed reassign', () => {
    const mockActionStatuses = [
      {
        actionId: 'action7',
        nbAgentsActionCreated: 1,
        nbAgentsAck: 0,
        type: 'POLICY_REASSIGN',
        nbAgentsActioned: 1,
        status: 'FAILED',
        expiration: '2099-09-16T10:00:00.000Z',
        newPolicyId: 'Policy1',
        creationTime: '2022-09-15T10:00:00.000Z',
        nbAgentsFailed: 1,
        completionTime: '2022-09-15T11:00:00.000Z',
      },
    ];
    mockUseActionStatus.mockReturnValue({
      currentActions: mockActionStatuses,
      abortUpgrade: mockAbortUpgrade,
      abortUnenroll: mockAbortUnenroll,
      isFirstLoading: false,
    });
    const result = testRenderer.render(component());

    expect(result.container.querySelector('[data-test-subj="statusTitle"]')!.textContent).toEqual(
      '0 of 1 agent assigned to a new policy'
    );
    expect(
      result.container
        .querySelector('[data-test-subj="statusDescription"]')!
        .textContent?.replace(/\s/g, '')
    ).toContain(
      'A problem occurred during this operation. Started on Sep 15, 2022 10:00 AM.'.replace(
        /\s/g,
        ''
      )
    );
  });

  it('should render agent activity for in progress policy reassign', () => {
    const mockActionStatuses = [
      {
        actionId: 'action7',
        nbAgentsActionCreated: 1,
        nbAgentsAck: 0,
        type: 'POLICY_REASSIGN',
        nbAgentsActioned: 1,
        status: 'IN_PROGRESS',
        expiration: '2099-09-16T10:00:00.000Z',
        newPolicyId: 'Policy1',
        creationTime: '2022-09-15T10:00:00.000Z',
        nbAgentsFailed: 0,
      },
    ];
    mockUseActionStatus.mockReturnValue({
      currentActions: mockActionStatuses,
      abortUpgrade: mockAbortUpgrade,
      abortUnenroll: mockAbortUnenroll,
      isFirstLoading: false,
    });
    const result = testRenderer.render(component());

    expect(result.container.querySelector('[data-test-subj="statusTitle"]')!.textContent).toEqual(
      'Reassigning 1 agent to Policy 1'
    );
    expect(
      result.container
        .querySelector('[data-test-subj="statusDescription"]')!
        .textContent?.replace(/\s/g, '')
    ).toContain('Started on Sep 15, 2022 10:00 AM.'.replace(/\s/g, ''));
  });

  it('should render agent activity for unknown action', () => {
    const mockActionStatuses = [
      {
        actionId: 'action8',
        nbAgentsActionCreated: 3,
        nbAgentsAck: 0,
        type: 'UNKNOWN',
        nbAgentsActioned: 3,
        status: 'COMPLETE',
        expiration: '2022-09-14T10:00:00.000Z',
        creationTime: '2022-09-15T10:00:00.000Z',
        completionTime: '2022-09-15T12:00:00.000Z',
        nbAgentsFailed: 0,
      },
    ];
    mockUseActionStatus.mockReturnValue({
      currentActions: mockActionStatuses,
      abortUpgrade: mockAbortUpgrade,
      abortUnenroll: mockAbortUnenroll,
      isFirstLoading: false,
    });
    const result = testRenderer.render(component());

    expect(result.container.querySelector('[data-test-subj="statusTitle"]')!.textContent).toEqual(
      '0 of 3 agents actioned'
    );
    expect(
      result.container
        .querySelector('[data-test-subj="statusDescription"]')!
        .textContent?.replace(/\s/g, '')
    ).toContain('Completed Sep 15, 2022 12:00 PM'.replace(/\s/g, ''));
  });

  it('should render agent activity for policy change no agents', () => {
    const mockActionStatuses = [
      {
        actionId: 'action8',
        nbAgentsActionCreated: 0,
        nbAgentsAck: 0,
        type: 'POLICY_CHANGE',
        nbAgentsActioned: 0,
        status: 'COMPLETE',
        expiration: '2099-09-16T10:00:00.000Z',
        policyId: 'Policy1',
        revision: 2,
        creationTime: '2022-09-15T10:00:00.000Z',
        nbAgentsFailed: 0,
        completionTime: '2022-09-15T11:00:00.000Z',
      },
    ];
    mockUseActionStatus.mockReturnValue({
      currentActions: mockActionStatuses,
      abortUpgrade: mockAbortUpgrade,
      abortUnenroll: mockAbortUnenroll,
      isFirstLoading: false,
    });
    const result = testRenderer.render(component());

    expect(result.container.querySelector('[data-test-subj="statusTitle"]')!.textContent).toEqual(
      'Policy changed'
    );
    expect(
      result.container
        .querySelector('[data-test-subj="statusDescription"]')!
        .textContent?.replace(/\s/g, '')
    ).toContain('Policy1 changed to revision 2 at Sep 15, 2022 10:00 AM.'.replace(/\s/g, ''));
  });

  it('should render scheduled unenroll activity with Cancel button and warning', () => {
    const mockActionStatuses = [
      {
        actionId: 'unenroll-action-1',
        nbAgentsActionCreated: 3,
        nbAgentsAck: 0,
        type: 'UNENROLL',
        nbAgentsActioned: 3,
        status: 'IN_PROGRESS',
        // startTime is in the future relative to the fake clock (2022-09-15T10:00:00)
        startTime: '2022-09-16T10:00:00.000Z',
        creationTime: '2022-09-15T10:00:00.000Z',
        nbAgentsFailed: 0,
      },
    ];
    mockUseActionStatus.mockReturnValue({
      currentActions: mockActionStatuses,
      abortUpgrade: mockAbortUpgrade,
      abortUnenroll: mockAbortUnenroll,
      isFirstLoading: false,
    });
    const result = testRenderer.render(component());

    expect(
      result.container.querySelector('[data-test-subj="unenrollInProgressTitle"]')!.textContent
    ).toEqual('3 agents scheduled to be unenrolled');
    expect(
      result.container
        .querySelector('[data-test-subj="unenrollInProgressDescription"]')!
        .textContent?.replace(/\s/g, '')
    ).toContain('Scheduled for Sep 16, 2022 10:00 AM'.replace(/\s/g, ''));
    expect(
      result.container.querySelector('[data-test-subj="unenrollGracePeriodWarning"]')
    ).toBeInTheDocument();
    expect(result.queryByTestId('abortUnenrollBtn')).toBeInTheDocument();

    act(() => {
      fireEvent.click(result.getByTestId('abortUnenrollBtn'));
    });
    expect(mockAbortUnenroll).toHaveBeenCalled();
  });

  it('should NOT render Cancel button for UNENROLL action with past startTime', () => {
    const mockActionStatuses = [
      {
        actionId: 'unenroll-action-2',
        nbAgentsActionCreated: 2,
        nbAgentsAck: 0,
        type: 'UNENROLL',
        nbAgentsActioned: 2,
        status: 'IN_PROGRESS',
        // startTime in the past (before fake clock 2022-09-15T10:00:00)
        startTime: '2022-09-14T10:00:00.000Z',
        creationTime: '2022-09-14T09:00:00.000Z',
        nbAgentsFailed: 0,
      },
    ];
    mockUseActionStatus.mockReturnValue({
      currentActions: mockActionStatuses,
      abortUpgrade: mockAbortUpgrade,
      abortUnenroll: mockAbortUnenroll,
      isFirstLoading: false,
    });
    const result = testRenderer.render(component());

    // Falls through to generic ActivityItem — no unenroll-specific test subj
    expect(result.queryByTestId('unenrollInProgressTitle')).not.toBeInTheDocument();
    expect(result.queryByTestId('abortUnenrollBtn')).not.toBeInTheDocument();
  });

  it('should render agent activity for policy change with agents', () => {
    const mockActionStatuses = [
      {
        actionId: 'action8',
        nbAgentsActionCreated: 3,
        nbAgentsAck: 3,
        type: 'POLICY_CHANGE',
        nbAgentsActioned: 3,
        status: 'COMPLETE',
        expiration: '2099-09-16T10:00:00.000Z',
        policyId: 'Policy1',
        revision: 2,
        creationTime: '2022-09-15T10:00:00.000Z',
        nbAgentsFailed: 0,
        completionTime: '2022-09-15T11:00:00.000Z',
      },
    ];
    mockUseActionStatus.mockReturnValue({
      currentActions: mockActionStatuses,
      abortUpgrade: mockAbortUpgrade,
      abortUnenroll: mockAbortUnenroll,
      isFirstLoading: false,
    });
    const result = testRenderer.render(component());

    expect(result.container.querySelector('[data-test-subj="statusTitle"]')!.textContent).toEqual(
      '3 agents applied policy change'
    );
    expect(
      result.container
        .querySelector('[data-test-subj="statusDescription"]')!
        .textContent?.replace(/\s/g, '')
    ).toContain('Policy1 changed to revision 2 at Sep 15, 2022 10:00 AM.'.replace(/\s/g, ''));
  });

  it('should render agent activity for an automatic upgrade', () => {
    const mockActionStatuses = [
      {
        actionId: 'action8',
        nbAgentsActionCreated: 3,
        nbAgentsAck: 0,
        type: 'UPGRADE',
        nbAgentsActioned: 3,
        is_automatic: true,
        status: 'IN_PROGRESS',
        expiration: '2099-09-16T10:00:00.000Z',
        policyId: 'Policy1',
        revision: 2,
        creationTime: '2022-09-15T10:00:00.000Z',
        nbAgentsFailed: 0,
        completionTime: '2022-09-15T11:00:00.000Z',
        version: '8.17.3',
      },
    ];
    mockUseActionStatus.mockReturnValue({
      currentActions: mockActionStatuses,
      abortUpgrade: mockAbortUpgrade,
      abortUnenroll: mockAbortUnenroll,
      isFirstLoading: false,
    });
    const result = testRenderer.render(component());

    expect(
      result.container.querySelector('[data-test-subj="upgradeInProgressTitle"]')!.textContent
    ).toContain('Upgrading 3 agents to version 8.17.3');
    expect(
      result.container
        .querySelector('[data-test-subj="manageAutoUpgradesButton"]')!
        .textContent?.replace(/\s/g, '')
    ).toContain('Manage auto-upgrade agents'.replace(/\s/g, ''));
  });

  it('should keep flyout state on new data', () => {
    const failedAction = {
      actionId: 'action1',
      nbAgentsActionCreated: 1,
      nbAgentsAck: 0,
      version: '8.5.0',
      startTime: '2022-09-14T10:00:00.000Z',
      type: 'UPGRADE',
      nbAgentsActioned: 1,
      status: 'FAILED',
      expiration: '2099-09-16T10:00:00.000Z',
      creationTime: '2022-09-14T10:00:00.000Z',
      nbAgentsFailed: 0,
      latestErrors: [
        {
          agentId: 'agent1',
          error: 'Agent 1 is not upgradeable',
          timestamp: '2022-09-14T10:00:00.000Z',
        },
      ],
    };
    const inProgressAction = {
      actionId: 'action2',
      nbAgentsActionCreated: 5,
      nbAgentsAck: 0,
      version: '8.5.0',
      startTime: '2022-09-14T10:00:00.000Z',
      type: 'UPGRADE',
      nbAgentsActioned: 5,
      status: 'IN_PROGRESS',
      expiration: '2099-09-16T10:00:00.000Z',
      creationTime: '2022-09-14T10:00:00.000Z',
      nbAgentsFailed: 0,
      hasRolloutPeriod: true,
    };
    mockUseActionStatus.mockImplementation((onAbortSuccess, refreshAgentActivity) => {
      if (!refreshAgentActivity) {
        return {
          currentActions: [failedAction],
          abortUpgrade: mockAbortUpgrade,
          abortUnenroll: mockAbortUnenroll,
          isFirstLoading: false,
        };
      } else {
        return {
          currentActions: [inProgressAction, failedAction],
          abortUpgrade: mockAbortUpgrade,
          abortUnenroll: mockAbortUnenroll,
          isFirstLoading: false,
        };
      }
    });
    const result = testRenderer.render(component());

    expect(result.getByText('Agent activity')).toBeInTheDocument();
    expect(result.container.querySelector('[data-test-subj="upgradeInProgressTitle"]')).toBe(null);

    act(() => {
      fireEvent.click(result.getByText('Show errors'));
    });

    expect(result.getByText('Agent 1 is not upgradeable')).toBeInTheDocument();

    result.rerender(component(true));

    expect(
      result.container.querySelector('[data-test-subj="upgradeInProgressTitle"]')!.textContent
    ).toEqual('Upgrading 5 agents to version 8.5.0');
    expect(result.getByText('Agent 1 is not upgradeable')).toBeInTheDocument();
  });

  describe('UNINSTALL actions', () => {
    const uninstallAction = {
      actionId: 'uninstall-1',
      nbAgentsActionCreated: 2,
      nbAgentsAck: 0,
      type: 'UNINSTALL',
      nbAgentsActioned: 2,
      status: 'IN_PROGRESS',
      startTime: '2099-09-15T10:00:00.000Z',
      expiration: '2099-09-16T10:00:00.000Z',
      creationTime: '2099-09-15T09:00:00.000Z',
      nbAgentsFailed: 0,
    };

    const mockStatus = (action: Record<string, unknown>) =>
      mockUseActionStatus.mockReturnValue({
        currentActions: [action],
        abortUpgrade: mockAbortUpgrade,
        abortUnenroll: mockAbortUnenroll,
        abortUninstall: mockAbortUninstall,
        isFirstLoading: false,
      });

    it('should render a scheduled uninstall as pending with its execution time and cancel it', async () => {
      mockStatus(uninstallAction);
      const result = testRenderer.render(component());

      expect(result.getByTestId('uninstallPendingTitle').textContent).toContain(
        'Uninstall pending: 2 agents'
      );
      expect(result.getByTestId('uninstallPendingDescription').textContent).toContain(
        'Scheduled for'
      );

      await act(async () => {
        fireEvent.click(result.getByTestId('abortUninstallBtn'));
      });
      expect(mockAbortUninstall).toHaveBeenCalledWith(
        expect.objectContaining({ actionId: 'uninstall-1' })
      );
    });

    it('should show an uninstall that skipped every agent as a regular action, not a cancellable one', () => {
      mockStatus({
        ...uninstallAction,
        nbAgentsActioned: 2,
        nbAgentsFailed: 2,
        latestErrors: [
          {
            agentId: 'a1',
            error: 'Agent a1 does not support the uninstall action.',
            timestamp: '',
          },
        ],
      });
      const result = testRenderer.render(component());

      expect(result.queryByTestId('abortUninstallBtn')).not.toBeInTheDocument();
      expect(result.queryByTestId('uninstallPendingTitle')).not.toBeInTheDocument();
    });

    it('should not offer cancel once the grace period has passed', () => {
      mockStatus({ ...uninstallAction, startTime: '2022-09-15T10:00:00.000Z' });
      const result = testRenderer.render(component());

      expect(result.queryByTestId('abortUninstallBtn')).not.toBeInTheDocument();
      expect(result.queryByTestId('uninstallPendingTitle')).not.toBeInTheDocument();
    });

    it('should render a completed uninstall', () => {
      mockStatus({
        ...uninstallAction,
        status: 'COMPLETE',
        nbAgentsAck: 2,
        startTime: '2022-09-15T10:00:00.000Z',
        completionTime: '2022-09-15T11:00:00.000Z',
      });
      const result = testRenderer.render(component());

      expect(result.container.querySelector('[data-test-subj="statusTitle"]')!.textContent).toEqual(
        '2 agents uninstalled'
      );
    });

    it('should render an expired uninstall', () => {
      mockStatus({
        ...uninstallAction,
        status: 'EXPIRED',
        startTime: '2022-09-15T10:00:00.000Z',
        expiration: '2022-09-16T10:00:00.000Z',
        creationTime: '2022-09-15T09:00:00.000Z',
      });
      const result = testRenderer.render(component());

      expect(result.container.querySelector('[data-test-subj="statusTitle"]')!.textContent).toEqual(
        'Agent uninstall expired'
      );
    });

    it('should render a cancelled uninstall', () => {
      mockStatus({
        ...uninstallAction,
        status: 'CANCELLED',
        startTime: '2022-09-15T10:00:00.000Z',
        cancellationTime: '2022-09-15T10:30:00.000Z',
      });
      const result = testRenderer.render(component());

      expect(result.container.querySelector('[data-test-subj="statusTitle"]')!.textContent).toEqual(
        'Uninstall of 2 agents cancelled'
      );
    });
  });
});
