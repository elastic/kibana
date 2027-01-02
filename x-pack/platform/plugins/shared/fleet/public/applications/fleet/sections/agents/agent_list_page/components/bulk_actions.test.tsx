/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, act, waitFor } from '@testing-library/react';

import type { Agent } from '../../../../types';
import { createFleetTestRendererMock } from '../../../../../../mock';
import type { LicenseService } from '../../../../services';
import { ExperimentalFeaturesService } from '../../../../services';
import { AgentReassignAgentPolicyModal } from '../../components/agent_reassign_policy_modal';
import {
  AgentForceUnenrollModal,
  AgentUnenrollAgentModal,
} from '../../components/agent_unenroll_modal';
import { useAuthz } from '../../../../../../hooks/use_authz';
import { useLicense } from '../../../../../../hooks/use_license';
import { useStartServices } from '../../../../../../hooks/use_core';

import { AgentBulkActions } from './bulk_actions';

jest.mock('../../../../../../services/experimental_features');
jest.mock('../../../../../../hooks/use_license');
jest.mock('../../../../../../hooks/use_authz');
jest.mock('../../../../../../hooks/use_core');
jest.mock('../../components/agent_reassign_policy_modal');
jest.mock('../../components/agent_unenroll_modal', () => ({
  ...jest.requireActual('../../components/agent_unenroll_modal'),
  AgentForceUnenrollModal: jest.fn().mockReturnValue(null),
  AgentUnenrollAgentModal: jest.fn().mockReturnValue(null),
}));
jest.mock('../hooks/export_csv', () => ({
  useExportCSV: jest.fn().mockReturnValue({
    generateReportingJobCSV: jest.fn(),
  }),
}));

const mockedUseLicence = useLicense as jest.MockedFunction<typeof useLicense>;
const mockedExperimentalFeaturesService = jest.mocked(ExperimentalFeaturesService);
const mockUseStartServices = useStartServices as jest.Mock;

const defaultProps = {
  nAgentsInTable: 10,
  totalManagedAgentIds: [],
  selectionMode: 'manual',
  currentQuery: '',
  selectedAgents: [],
  agentsOnCurrentPage: [],
  refreshAgents: () => undefined,
  allTags: [],
  agentPolicies: [],
  unsupportedMigrateAgents: [],
  unsupportedPrivilegeLevelChangeAgents: [],
  selectionHasFleetServer: false,
};

/**
 * Helper to navigate into a submenu panel in the hierarchical menu.
 * Waits briefly for panel transition to complete.
 */
async function navigateToSubmenu(
  results: { getByText: (text: string) => HTMLElement },
  submenuText: string
) {
  const submenuButton = results.getByText(submenuText).closest('button');
  if (submenuButton) {
    await act(async () => {
      fireEvent.click(submenuButton);
    });
    // Wait a bit for panel transition
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const makeUninstallableAgent = (id: string, { pending = true } = {}): Agent =>
  ({
    id,
    active: true,
    uninstall_pending: pending,
    local_metadata: { elastic: { agent: { uninstallable: true } } },
  }) as Partial<Agent> as Agent;

describe('AgentBulkActions', () => {
  const mockStartServices = (isServerlessEnabled?: boolean) => {
    mockUseStartServices.mockReturnValue({
      notifications: {
        toasts: {
          addError: jest.fn(),
        },
      },
      docLinks: {
        links: {
          fleet: {},
          logstash: {},
          kibana: {},
          observability: {},
        },
      },
      cloud: {
        isServerlessEnabled,
      },
      reporting: {},
      featureFlags: {
        useBooleanValue: jest.fn().mockReturnValue(true),
      },
    });
  };

  beforeAll(() => {
    mockedExperimentalFeaturesService.get.mockReturnValue({} as any);
    jest.mocked(useAuthz).mockReturnValue({
      fleet: {
        allAgents: true,
        readAgents: true,
      },
      integrations: {},
    } as any);
    mockStartServices(true);
  });

  beforeEach(() => {
    mockedUseLicence.mockReturnValue({
      hasAtLeast: () => false,
    } as unknown as LicenseService);
    jest.mocked(AgentReassignAgentPolicyModal).mockReset();
    jest.mocked(AgentReassignAgentPolicyModal).mockReturnValue(null);
  });

  afterEach(() => {
    mockedUseLicence.mockReturnValue({
      hasAtLeast: () => false,
    } as unknown as LicenseService);
  });

  function render(props: any) {
    const renderer = createFleetTestRendererMock();
    return renderer.render(<AgentBulkActions {...props} />);
  }

  describe('When in manual selection mode', () => {
    it('should show top-level actions for the selected agents', async () => {
      mockedUseLicence.mockReturnValue({
        hasAtLeast: (licenseType: string) => licenseType === 'enterprise',
      } as unknown as LicenseService);

      const results = render({
        ...defaultProps,
        selectedAgents: [{ id: 'agent1', tags: ['oldTag'] }, { id: 'agent2' }] as Agent[],
      });

      const bulkActionsButton = results.getByTestId('agentBulkActionsButton');
      await act(async () => {
        fireEvent.click(bulkActionsButton);
      });

      // Check top-level items
      expect(results.getByText('Add / remove tags').closest('button')!).toBeEnabled();
      expect(results.getByText('Assign to new policy').closest('button')!).toBeEnabled();
      expect(results.getByText('Upgrade 2 agents').closest('button')!).toBeEnabled();

      // Check submenu triggers exist
      expect(results.getByText('Upgrade management')).toBeInTheDocument();
      expect(results.getByText('Maintenance and diagnostics')).toBeInTheDocument();
      expect(results.getByText('Security and removal')).toBeInTheDocument();
    });

    it('should show upgrade management submenu items', async () => {
      mockedUseLicence.mockReturnValue({
        hasAtLeast: (licenseType: string) => licenseType === 'enterprise',
      } as unknown as LicenseService);

      const results = render({
        ...defaultProps,
        selectedAgents: [{ id: 'agent1' }, { id: 'agent2' }] as Agent[],
      });

      const bulkActionsButton = results.getByTestId('agentBulkActionsButton');
      await act(async () => {
        fireEvent.click(bulkActionsButton);
      });

      await navigateToSubmenu(results, 'Upgrade management');

      expect(results.getByText('Schedule upgrade for 2 agents').closest('button')!).toBeDisabled();
      expect(results.getByText('Restart upgrade for 2 agents').closest('button')!).toBeEnabled();
    });

    it('should show maintenance and diagnostics submenu items', async () => {
      mockedUseLicence.mockReturnValue({
        hasAtLeast: (licenseType: string) => licenseType === 'enterprise',
      } as unknown as LicenseService);

      const results = render({
        ...defaultProps,
        selectedAgents: [{ id: 'agent1' }, { id: 'agent2' }] as Agent[],
      });

      const bulkActionsButton = results.getByTestId('agentBulkActionsButton');
      await act(async () => {
        fireEvent.click(bulkActionsButton);
      });

      await navigateToSubmenu(results, 'Maintenance and diagnostics');

      expect(
        results.getByText('Request diagnostics for 2 agents').closest('button')!
      ).toBeEnabled();
      expect(results.getByText('Migrate 2 agents').closest('button')!).toBeEnabled();
    });

    it('should show restart agents item as top-level action', async () => {
      mockedUseLicence.mockReturnValue({
        hasAtLeast: (licenseType: string) => licenseType === 'enterprise',
      } as unknown as LicenseService);

      const results = render({
        ...defaultProps,
        selectedAgents: [{ id: 'agent1' }, { id: 'agent2' }] as Agent[],
      });

      const bulkActionsButton = results.getByTestId('agentBulkActionsButton');
      await act(async () => {
        fireEvent.click(bulkActionsButton);
      });

      expect(results.getByText('Restart 2 agents').closest('button')!).toBeEnabled();
    });

    it('should show uninstall agents item with a Beta badge and open the confirmation modal', async () => {
      mockedUseLicence.mockReturnValue({
        hasAtLeast: (licenseType: string) => licenseType === 'enterprise',
      } as unknown as LicenseService);

      const results = render({
        ...defaultProps,
        selectedAgents: [makeUninstallableAgent('agent1'), { id: 'agent2' }] as Agent[],
      });

      await act(async () => {
        fireEvent.click(results.getByTestId('agentBulkActionsButton'));
      });
      await navigateToSubmenu(results, 'Security and removal');

      const item = results.getByTestId('agentBulkActionsUninstall');
      expect(item).toBeEnabled();
      expect(item).toHaveTextContent('Uninstall 2 agents');
      expect(item).toHaveTextContent('Beta');

      await act(async () => {
        fireEvent.click(item);
      });

      expect(results.getByTestId('agentUninstallModal')).toBeInTheDocument();
      expect(results.getByTestId('agentUninstallModalDescription')).toHaveTextContent(
        'This applies to 2 agents'
      );
    });

    it('should refresh the agents list when the uninstall modal is closed', async () => {
      mockedUseLicence.mockReturnValue({
        hasAtLeast: (licenseType: string) => licenseType === 'enterprise',
      } as unknown as LicenseService);
      const refreshAgents = jest.fn();

      const results = render({
        ...defaultProps,
        refreshAgents,
        selectedAgents: [makeUninstallableAgent('agent1')] as Agent[],
      });

      await act(async () => {
        fireEvent.click(results.getByTestId('agentBulkActionsButton'));
      });
      await navigateToSubmenu(results, 'Security and removal');
      await act(async () => {
        fireEvent.click(results.getByTestId('agentBulkActionsUninstall'));
      });
      await act(async () => {
        fireEvent.click(results.getByTestId('confirmModalCancelButton'));
      });

      expect(refreshAgents).toHaveBeenCalledTimes(1);
    });

    it('should disable the uninstall agents item without fleet agents all privileges', async () => {
      jest.mocked(useAuthz).mockReturnValue({
        fleet: { allAgents: false, readAgents: true },
        integrations: {},
      } as any);
      try {
        const results = render({
          ...defaultProps,
          selectedAgents: [makeUninstallableAgent('agent1')],
        });

        await act(async () => {
          fireEvent.click(results.getByTestId('agentBulkActionsButton'));
        });
        await navigateToSubmenu(results, 'Security and removal');

        expect(results.getByTestId('agentBulkActionsUninstall')).toBeDisabled();
      } finally {
        jest.mocked(useAuthz).mockReturnValue({
          fleet: { allAgents: true, readAgents: true },
          integrations: {},
        } as any);
      }
    });

    it('should disable the uninstall agents item with a tooltip when no selected agent supports it', async () => {
      const results = render({
        ...defaultProps,
        selectedAgents: [{ id: 'agent1' }, { id: 'agent2' }] as Agent[],
      });

      await act(async () => {
        fireEvent.click(results.getByTestId('agentBulkActionsButton'));
      });
      await navigateToSubmenu(results, 'Security and removal');

      const item = results.getByTestId('agentBulkActionsUninstall');
      expect(item).toBeDisabled();

      fireEvent.mouseOver(item.parentElement ?? item);
      await waitFor(() =>
        expect(
          results.getByText('None of the selected agents support remote uninstall.')
        ).toBeInTheDocument()
      );
    });

    it('should disable the uninstall agents item with an unenroll first tooltip when capable agents are not unenrolled', async () => {
      const results = render({
        ...defaultProps,
        selectedAgents: [
          { id: 'agent1' },
          makeUninstallableAgent('agent2', { pending: false }),
        ] as Agent[],
      });

      await act(async () => {
        fireEvent.click(results.getByTestId('agentBulkActionsButton'));
      });
      await navigateToSubmenu(results, 'Security and removal');

      const item = results.getByTestId('agentBulkActionsUninstall');
      expect(item).toBeDisabled();

      fireEvent.mouseOver(item.parentElement ?? item);
      await waitFor(() =>
        expect(results.getByText(/Unenroll the selected agents first/)).toBeInTheDocument()
      );
    });

    it('should enable the uninstall agents item when at least one selected agent is eligible', async () => {
      const results = render({
        ...defaultProps,
        selectedAgents: [
          { id: 'agent1' },
          makeUninstallableAgent('agent2', { pending: false }),
          makeUninstallableAgent('agent3'),
        ] as Agent[],
      });

      await act(async () => {
        fireEvent.click(results.getByTestId('agentBulkActionsButton'));
      });
      await navigateToSubmenu(results, 'Security and removal');

      expect(results.getByTestId('agentBulkActionsUninstall')).toBeEnabled();
    });

    it('should enable the uninstall agents item for a query selection', async () => {
      const results = render({
        ...defaultProps,
        selectionMode: 'query',
        currentQuery: 'status:online',
        nAgentsInTable: 25,
      });

      await act(async () => {
        fireEvent.click(results.getByTestId('agentBulkActionsButton'));
      });
      await navigateToSubmenu(results, 'Security and removal');

      expect(results.getByTestId('agentBulkActionsUninstall')).toBeEnabled();
    });

    it('should not show the uninstall agents item when the feature flag is off', async () => {
      mockUseStartServices.mockReturnValue({
        notifications: { toasts: { addError: jest.fn() } },
        docLinks: { links: { fleet: {}, logstash: {}, kibana: {}, observability: {} } },
        cloud: { isServerlessEnabled: true },
        reporting: {},
        featureFlags: { useBooleanValue: jest.fn().mockReturnValue(false) },
      });
      try {
        const results = render({
          ...defaultProps,
          selectedAgents: [{ id: 'agent1' }, { id: 'agent2' }] as Agent[],
        });

        await act(async () => {
          fireEvent.click(results.getByTestId('agentBulkActionsButton'));
        });

        expect(results.queryByTestId('agentBulkActionsUninstall')).not.toBeInTheDocument();
      } finally {
        mockStartServices(true);
      }
    });

    it('should show security and removal submenu items', async () => {
      mockedUseLicence.mockReturnValue({
        hasAtLeast: (licenseType: string) => licenseType === 'enterprise',
      } as unknown as LicenseService);

      const results = render({
        ...defaultProps,
        selectedAgents: [{ id: 'agent1' }, { id: 'agent2' }] as Agent[],
      });

      const bulkActionsButton = results.getByTestId('agentBulkActionsButton');
      await act(async () => {
        fireEvent.click(bulkActionsButton);
      });

      await navigateToSubmenu(results, 'Security and removal');

      expect(results.getByText('Unenroll 2 agents').closest('button')!).toBeEnabled();
      expect(
        results.getByText('Remove root privilege for 2 agents').closest('button')!
      ).toBeEnabled();
    });

    it('should allow scheduled upgrades if the license allows it', async () => {
      mockedUseLicence.mockReturnValue({
        hasAtLeast: () => true,
      } as unknown as LicenseService);

      const results = render({
        ...defaultProps,
        selectedAgents: [{ id: 'agent1', tags: ['oldTag'] }, { id: 'agent2' }] as Agent[],
      });

      const bulkActionsButton = results.getByTestId('agentBulkActionsButton');
      await act(async () => {
        fireEvent.click(bulkActionsButton);
      });

      await navigateToSubmenu(results, 'Upgrade management');

      expect(results.getByText('Schedule upgrade for 2 agents').closest('button')!).toBeEnabled();
    });
    it('should show disabled CSV action if user does not have generateAgentReports permission', async () => {
      mockStartServices(false);
      jest.mocked(useAuthz).mockReturnValue({
        fleet: {
          allAgents: true,
          readAgents: true,
          generateAgentReports: false,
        },
        integrations: {},
      } as any);

      const results = render({
        ...defaultProps,
        selectionMode: 'query',
        currentQuery: '(Base query)',
      });

      const bulkActionsButton = results.getByTestId('agentBulkActionsButton');
      await act(async () => {
        fireEvent.click(bulkActionsButton);
      });

      await navigateToSubmenu(results, 'Maintenance and diagnostics');

      const exportToCSVButton = results.queryByTestId('bulkAgentExportBtn');
      expect(exportToCSVButton).toBeInTheDocument();
      expect(exportToCSVButton).toBeDisabled();
    });

    it('should show enabled CSV action if user has generateAgentReports permission', async () => {
      mockStartServices(true);
      jest.mocked(useAuthz).mockReturnValue({
        fleet: {
          allAgents: true,
          readAgents: true,
          generateAgentReports: true,
        },
        integrations: {},
      } as any);

      const results = render({
        ...defaultProps,
        selectionMode: 'query',
        currentQuery: '(Base query)',
      });

      const bulkActionsButton = results.getByTestId('agentBulkActionsButton');
      await act(async () => {
        fireEvent.click(bulkActionsButton);
      });

      await navigateToSubmenu(results, 'Maintenance and diagnostics');

      const exportToCSVButton = results.queryByTestId('bulkAgentExportBtn');
      expect(exportToCSVButton).toBeInTheDocument();
      expect(exportToCSVButton).toBeEnabled();
    });

    it('should show only export menu item for OPAMP agents', async () => {
      const results = render({
        ...defaultProps,
        selectedAgents: [
          { id: 'agent1', type: 'OPAMP' },
          { id: 'agent2', type: 'PERMANENT' },
        ] as Agent[],
      });

      const bulkActionsButton = results.getByTestId('agentBulkActionsButton');
      await act(async () => {
        fireEvent.click(bulkActionsButton);
      });

      const exportToCSVButton = results.queryByTestId('bulkAgentExportBtn');
      expect(exportToCSVButton).toBeInTheDocument();
      expect(exportToCSVButton).toBeEnabled();

      // Should not show other menu items
      expect(results.queryByText('Add / remove tags')).toBeNull();
      expect(results.queryByText('Assign to new policy')).toBeNull();
      expect(results.queryByText('Upgrade')).toBeNull();
      expect(results.queryByText('Upgrade management')).toBeNull();
      expect(results.queryByText('Maintenance and diagnostics')).toBeNull();
      expect(results.queryByText('Security and removal')).toBeNull();
    });
  });

  describe('Unenroll', () => {
    it.each([true, false])(
      'should pass selectionHasFleetServer=%s to the unenroll modal',
      async (selectionHasFleetServer) => {
        jest.mocked(AgentUnenrollAgentModal).mockClear();
        const results = render({
          ...defaultProps,
          selectedAgents: [{ id: 'agent1' }, { id: 'agent2' }] as Agent[],
          selectionHasFleetServer,
        });
        await act(async () => {
          fireEvent.click(results.getByTestId('agentBulkActionsButton'));
        });
        await navigateToSubmenu(results, 'Security and removal');
        await act(async () => {
          fireEvent.click(results.getByTestId('agentBulkActionsUnenroll'));
        });

        expect(jest.mocked(AgentUnenrollAgentModal)).toHaveBeenCalledWith(
          expect.objectContaining({ hasFleetServer: selectionHasFleetServer }),
          expect.anything()
        );
      }
    );
  });

  describe('Force unenroll', () => {
    const openForceUnenrollModal = async (props: any) => {
      const results = render({
        ...defaultProps,
        selectedAgents: [{ id: 'agent1' }, { id: 'agent2' }] as Agent[],
        ...props,
      });
      await act(async () => {
        fireEvent.click(results.getByTestId('agentBulkActionsButton'));
      });
      await navigateToSubmenu(results, 'Security and removal');
      await act(async () => {
        fireEvent.click(results.getByTestId('agentBulkActionsForceUnenroll'));
      });
    };

    beforeEach(() => {
      jest.mocked(AgentForceUnenrollModal).mockClear();
    });

    it('should warn about Fleet Server when the selection includes it', async () => {
      await openForceUnenrollModal({ selectionHasFleetServer: true });

      expect(jest.mocked(AgentForceUnenrollModal)).toHaveBeenCalledWith(
        expect.objectContaining({ hasFleetServer: true }),
        expect.anything()
      );
    });

    it('should not warn about Fleet Server when the selection does not include it', async () => {
      await openForceUnenrollModal({ selectionHasFleetServer: false });

      expect(jest.mocked(AgentForceUnenrollModal)).toHaveBeenCalledWith(
        expect.objectContaining({ hasFleetServer: false }),
        expect.anything()
      );
    });
  });

  describe('When in query selection mode', () => {
    it('should show top-level actions for all agents', async () => {
      mockedUseLicence.mockReturnValue({
        hasAtLeast: (licenseType: string) => licenseType === 'enterprise',
      } as unknown as LicenseService);

      const results = render({
        ...defaultProps,
        selectionMode: 'query',
      });

      const bulkActionsButton = results.getByTestId('agentBulkActionsButton');
      await act(async () => {
        fireEvent.click(bulkActionsButton);
      });

      // Check top-level items
      expect(results.getByText('Add / remove tags').closest('button')!).toBeEnabled();
      expect(results.getByText('Assign to new policy').closest('button')!).toBeEnabled();
      expect(results.getByText('Upgrade 10 agents').closest('button')!).toBeEnabled();
    });

    it('should show correct agent counts excluding managed agents', async () => {
      mockedUseLicence.mockReturnValue({
        hasAtLeast: (licenseType: string) => licenseType === 'enterprise',
      } as unknown as LicenseService);

      const results = render({
        ...defaultProps,
        totalManagedAgentIds: ['agentId1', 'agentId2'],
        selectionMode: 'query',
      });

      const bulkActionsButton = results.getByTestId('agentBulkActionsButton');
      await act(async () => {
        fireEvent.click(bulkActionsButton);
      });

      // Should show 8 agents (10 - 2 managed)
      expect(results.getByText('Upgrade 8 agents').closest('button')!).toBeEnabled();

      await navigateToSubmenu(results, 'Security and removal');

      expect(results.getByText('Unenroll 8 agents').closest('button')!).toBeEnabled();
    });

    it('should generate a correct kuery to select agents when no managed agents are listed', async () => {
      const results = render({
        ...defaultProps,
        selectionMode: 'query',
        currentQuery: '(Base query)',
      });

      const bulkActionsButton = results.getByTestId('agentBulkActionsButton');
      await act(async () => {
        fireEvent.click(bulkActionsButton);
      });

      expect(results.getByText('Assign to new policy').closest('button')!).toBeEnabled();
      await act(async () => {
        fireEvent.click(results.getByText('Assign to new policy').closest('button')!);
      });

      expect(jest.mocked(AgentReassignAgentPolicyModal)).toHaveBeenCalledWith(
        expect.objectContaining({
          agents: '(Base query)',
        }),
        expect.anything()
      );
    });

    it('should generate a correct kuery that excludes managed agents', async () => {
      const results = render({
        ...defaultProps,
        totalManagedAgentIds: ['agentId1', 'agentId2'],
        selectionMode: 'query',
        currentQuery: '(Base query)',
      });

      const bulkActionsButton = results.getByTestId('agentBulkActionsButton');
      await act(async () => {
        fireEvent.click(bulkActionsButton);
      });

      expect(results.getByText('Assign to new policy').closest('button')!).toBeEnabled();
      await act(async () => {
        fireEvent.click(results.getByText('Assign to new policy').closest('button')!);
      });

      expect(jest.mocked(AgentReassignAgentPolicyModal)).toHaveBeenCalledWith(
        expect.objectContaining({
          agents: '((Base query)) AND NOT (fleet-agents.agent.id : ("agentId1" or "agentId2"))',
        }),
        expect.anything()
      );
    });

    it('should show enabled CSV action if user has generateAgentReports permission', async () => {
      mockStartServices(false);
      jest.mocked(useAuthz).mockReturnValue({
        fleet: {
          allAgents: true,
          readAgents: true,
          generateAgentReports: true,
        },
        integrations: {},
      } as any);

      const results = render({
        ...defaultProps,
        selectionMode: 'query',
        currentQuery: '(Base query)',
      });

      const bulkActionsButton = results.getByTestId('agentBulkActionsButton');
      await act(async () => {
        fireEvent.click(bulkActionsButton);
      });

      await navigateToSubmenu(results, 'Maintenance and diagnostics');

      const exportToCSVButton = results.queryByTestId('bulkAgentExportBtn');
      expect(exportToCSVButton).toBeInTheDocument();
      expect(exportToCSVButton).toBeEnabled();
    });

    it('should show disabled CSV action if user does not have generateAgentReports permission', async () => {
      mockStartServices(true);
      jest.mocked(useAuthz).mockReturnValue({
        fleet: {
          allAgents: true,
          readAgents: true,
          generateAgentReports: false,
        },
        integrations: {},
      } as any);

      const results = render({
        ...defaultProps,
        selectionMode: 'query',
        currentQuery: '(Base query)',
      });

      const bulkActionsButton = results.getByTestId('agentBulkActionsButton');
      await act(async () => {
        fireEvent.click(bulkActionsButton);
      });

      await navigateToSubmenu(results, 'Maintenance and diagnostics');

      const exportToCSVButton = results.queryByTestId('bulkAgentExportBtn');
      expect(exportToCSVButton).toBeInTheDocument();
      expect(exportToCSVButton).toBeDisabled();
    });
  });

  describe('Menu hierarchy', () => {
    it('should render all submenu groups at root level', async () => {
      mockedUseLicence.mockReturnValue({
        hasAtLeast: () => true,
      } as unknown as LicenseService);

      const results = render({
        ...defaultProps,
        selectedAgents: [{ id: 'agent1' }] as Agent[],
      });

      const bulkActionsButton = results.getByTestId('agentBulkActionsButton');
      await act(async () => {
        fireEvent.click(bulkActionsButton);
      });

      // Verify all three submenu groups exist at root level
      expect(results.getByText('Upgrade management')).toBeInTheDocument();
      expect(results.getByText('Maintenance and diagnostics')).toBeInTheDocument();
      expect(results.getByText('Security and removal')).toBeInTheDocument();
    });
  });
});
