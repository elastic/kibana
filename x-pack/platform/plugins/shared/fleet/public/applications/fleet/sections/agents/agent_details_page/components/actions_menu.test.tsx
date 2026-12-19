/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, waitFor } from '@testing-library/react';

import { createFleetTestRendererMock } from '../../../../../../mock';
import type { Agent, AgentPolicy } from '../../../../types';
import { ExperimentalFeaturesService } from '../../../../services';
import { useAuthz } from '../../../../../../hooks/use_authz';
import { useAgentVersion } from '../../../../../../hooks/use_agent_version';
import type { LicenseService } from '../../../../../../../common/services';
import { useLicense } from '../../../../../../hooks/use_license';

import { AgentDetailsActionMenu } from './actions_menu';

jest.mock('../../../../../../services/experimental_features');
jest.mock('../../../../../../hooks/use_authz');
jest.mock('../../../../../../hooks/use_agent_version');
jest.mock('../../../../../../hooks/use_license');

const mockedExperimentalFeaturesService = jest.mocked(ExperimentalFeaturesService);
const mockedUseAuthz = jest.mocked(useAuthz);
const mockedUseAgentVersion = jest.mocked(useAgentVersion);
const mockedUseLicense = useLicense as jest.MockedFunction<typeof useLicense>;

function renderActions({
  agent,
  agentPolicy,
  onAddRemoveTagsClick = jest.fn(),
}: {
  agent: Agent;
  agentPolicy?: AgentPolicy;
  onAddRemoveTagsClick?: jest.Mock;
}) {
  const renderer = createFleetTestRendererMock();

  const utils = renderer.render(
    <AgentDetailsActionMenu
      agent={agent}
      agentPolicy={agentPolicy}
      assignFlyoutOpenByDefault={false}
      onCancelReassign={jest.fn()}
      onAddRemoveTagsClick={onAddRemoveTagsClick}
    />
  );

  fireEvent.click(utils.getByRole('button'));

  return { utils };
}

/**
 * Helper to navigate into a submenu panel in the hierarchical menu.
 * Waits for the submenu panel to actually commit rather than a fixed delay.
 */
async function navigateToSubmenu(
  utils: ReturnType<typeof renderActions>['utils'],
  submenuText: string
) {
  const submenuButton = utils.getByText(submenuText).closest('button');
  if (submenuButton) {
    fireEvent.click(submenuButton);
    // The child panel renders a back-navigation title button, so waiting for it
    // guarantees the incoming panel and its items have committed to the DOM.
    await utils.findByTestId('contextMenuPanelTitleButton');
  }
}

describe('AgentDetailsActionMenu', () => {
  beforeEach(() => {
    mockedExperimentalFeaturesService.get.mockReturnValue({
      enableAgentPrivilegeLevelChange: true,
    } as any);
    mockedUseLicense.mockReturnValue({
      hasAtLeast: () => true,
    } as unknown as LicenseService);
    mockedUseAuthz.mockReturnValue({
      fleet: {
        readAgents: true,
        allAgents: true,
      },
      integrations: {},
    } as any);
    mockedUseAgentVersion.mockReturnValue('8.10.2');
  });

  describe('Menu structure', () => {
    it('should render hierarchical menu with submenus', async () => {
      const { utils } = renderActions({
        agent: {
          active: true,
          status: 'online',
          local_metadata: { elastic: { agent: { version: '8.8.0' } } },
        } as any,
        agentPolicy: {
          is_managed: false,
        } as AgentPolicy,
      });

      // Check top-level items are visible (no "View agent" since we're already on details page)
      expect(utils.getByText('Add / remove tags')).toBeInTheDocument();
      expect(utils.getByText('Assign to new policy')).toBeInTheDocument();
      expect(utils.getByText('Upgrade agent')).toBeInTheDocument();

      // Check submenu headers are visible
      expect(utils.getByText('Maintenance and diagnostics')).toBeInTheDocument();
      expect(utils.getByText('Security and removal')).toBeInTheDocument();
    });

    it('should NOT show "View agent" item since we are already on agent details page', () => {
      const { utils } = renderActions({
        agent: {
          active: true,
          status: 'online',
        } as any,
        agentPolicy: {
          is_managed: false,
        } as AgentPolicy,
      });

      expect(utils.queryByText('View agent')).not.toBeInTheDocument();
    });
  });

  describe('Add / remove tags action', () => {
    it('should keep the menu open and pass a callback that closes it', async () => {
      const onAddRemoveTagsClick = jest.fn();
      const { utils } = renderActions({
        agent: { active: true, status: 'online' } as any,
        agentPolicy: { is_managed: false } as AgentPolicy,
        onAddRemoveTagsClick,
      });

      fireEvent.click(utils.getByText('Add / remove tags'));

      expect(onAddRemoveTagsClick).toHaveBeenCalledWith(
        expect.any(HTMLElement),
        expect.any(Function)
      );
      expect(utils.getByText('Assign to new policy')).toBeInTheDocument();

      const [[, closeMenu]] = onAddRemoveTagsClick.mock.calls;
      act(() => closeMenu());

      await waitFor(() =>
        expect(utils.queryByText('Assign to new policy')).not.toBeInTheDocument()
      );
    });
  });

  describe('Request Diagnotics action', () => {
    async function renderAndGetDiagnosticsButton({
      agent,
      agentPolicy,
    }: {
      agent: Agent;
      agentPolicy?: AgentPolicy;
    }) {
      const { utils } = renderActions({
        agent,
        agentPolicy,
      });

      // Navigate to maintenance submenu
      const maintenanceButton = utils.queryByText('Maintenance and diagnostics');
      if (maintenanceButton) {
        await navigateToSubmenu(utils, 'Maintenance and diagnostics');
      }

      return utils.queryByTestId('requestAgentDiagnosticsBtn');
    }

    it('should render an active action button if agent version >= 8.7', async () => {
      const res = await renderAndGetDiagnosticsButton({
        agent: {
          active: true,
          status: 'online',
          local_metadata: { elastic: { agent: { version: '8.8.0' } } },
        } as any,
        agentPolicy: {} as AgentPolicy,
      });

      expect(res).not.toBe(null);
      expect(res).toBeEnabled();
    });

    it('should render an active action button if agent version >= 8.7 and policy is_managed', async () => {
      const res = await renderAndGetDiagnosticsButton({
        agent: {
          active: true,
          status: 'online',
          local_metadata: { elastic: { agent: { version: '8.8.0' } } },
        } as any,
        agentPolicy: {
          is_managed: true,
        } as AgentPolicy,
      });

      expect(res).not.toBe(null);
      expect(res).toBeEnabled();
    });

    it('should render a disabled action button if agent version < 8.7', async () => {
      const res = await renderAndGetDiagnosticsButton({
        agent: {
          active: true,
          status: 'online',
          local_metadata: { elastic: { agent: { version: '8.6.0' } } },
        } as any,
        agentPolicy: {
          is_managed: true,
        } as AgentPolicy,
      });

      expect(res).not.toBe(null);
      expect(res).not.toBeEnabled();
    });

    it('should not render an active action button if agent version >= 8.7 and user do not have Agent:Read authz', async () => {
      mockedUseAuthz.mockReturnValue({
        fleet: {
          readAgents: false,
        },
        integrations: {},
      } as any);
      const { utils } = renderActions({
        agent: {
          active: true,
          status: 'online',
          local_metadata: { elastic: { agent: { version: '8.8.0' } } },
        } as any,
        agentPolicy: {} as AgentPolicy,
      });

      // With no read permissions, the maintenance submenu might not appear or diagnostics won't be there
      const maintenanceButton = utils.queryByText('Maintenance and diagnostics');
      if (maintenanceButton) {
        await navigateToSubmenu(utils, 'Maintenance and diagnostics');
        expect(utils.queryByTestId('requestAgentDiagnosticsBtn')).toBe(null);
      }
    });
  });

  describe('View agent JSON action', () => {
    async function renderAndGetViewJSONButton({
      agent,
      agentPolicy,
    }: {
      agent: Agent;
      agentPolicy?: AgentPolicy;
    }) {
      const { utils } = renderActions({
        agent,
        agentPolicy,
      });

      // Navigate to maintenance submenu (View agent JSON is now under Maintenance and diagnostics)
      const maintenanceButton = utils.queryByText('Maintenance and diagnostics');
      if (maintenanceButton) {
        await navigateToSubmenu(utils, 'Maintenance and diagnostics');
      }

      return utils.queryByTestId('viewAgentDetailsJsonBtn');
    }

    it('should render an active button', async () => {
      const res = await renderAndGetViewJSONButton({
        agent: {} as any,
        agentPolicy: {} as AgentPolicy,
      });

      expect(res).not.toBe(null);
      expect(res).toBeEnabled();
    });

    it('should render an active button for managed agent policy', async () => {
      const res = await renderAndGetViewJSONButton({
        agent: {} as any,
        agentPolicy: {
          is_managed: true,
        } as AgentPolicy,
      });

      expect(res).not.toBe(null);
      expect(res).toBeEnabled();
    });
  });

  describe('Restart upgrade action', () => {
    async function renderAndGetRestartUpgradeButton({
      agent,
      agentPolicy,
    }: {
      agent: Agent;
      agentPolicy?: AgentPolicy;
    }) {
      const { utils } = renderActions({
        agent,
        agentPolicy,
      });

      // Navigate to upgrade management submenu
      const upgradeManagementButton = utils.queryByText('Upgrade management');
      if (upgradeManagementButton) {
        await navigateToSubmenu(utils, 'Upgrade management');
      }

      return utils.queryByTestId('restartUpgradeBtn');
    }

    it('should render an active button when agent is stuck in updating', async () => {
      const res = await renderAndGetRestartUpgradeButton({
        agent: {
          status: 'updating',
          upgrade_started_at: '2022-11-21T12:27:24Z',
          local_metadata: { elastic: { agent: { version: '8.8.0', upgradeable: true } } },
        } as any,
        agentPolicy: {} as AgentPolicy,
      });

      expect(res).not.toBe(null);
      expect(res).toBeEnabled();
    });

    it('should render disabled action if agent is not stuck in updating', async () => {
      const res = await renderAndGetRestartUpgradeButton({
        agent: {
          status: 'updating',
          upgrade_started_at: new Date().toISOString(),
          local_metadata: { elastic: { agent: { version: '8.8.0', upgradeable: true } } },
        } as any,
        agentPolicy: {} as AgentPolicy,
      });

      // Button should exist but be disabled
      expect(res).not.toBe(null);
      expect(res).not.toBeEnabled();
    });

    it('should not render upgrade management submenu if agent is not upgradeable', async () => {
      const { utils } = renderActions({
        agent: {
          active: true,
          status: 'online',
          local_metadata: { elastic: { agent: { version: '8.8.0', upgradeable: false } } },
        } as any,
        agentPolicy: {
          is_managed: false,
        } as AgentPolicy,
      });

      expect(utils.queryByText('Upgrade management')).toBe(null);
    });
  });

  describe('Upgrade action', () => {
    function renderAndGetUpgradeButton({
      agent,
      agentPolicy,
    }: {
      agent: Agent;
      agentPolicy?: AgentPolicy;
    }) {
      const { utils } = renderActions({
        agent,
        agentPolicy,
      });

      return utils.queryByTestId('upgradeBtn');
    }

    it('should render an active action button if agent version is not the latest', async () => {
      const res = renderAndGetUpgradeButton({
        agent: {
          active: true,
          status: 'online',
          local_metadata: { elastic: { agent: { version: '8.8.0', upgradeable: true } } },
        } as any,
        agentPolicy: {} as AgentPolicy,
      });

      expect(res).not.toBe(null);
      expect(res).toBeEnabled();
    });

    it('should render an enabled action button if agent version is latest', async () => {
      const res = renderAndGetUpgradeButton({
        agent: {
          active: true,
          status: 'online',
          local_metadata: { elastic: { agent: { version: '8.10.2', upgradeable: true } } },
        } as any,
        agentPolicy: {} as AgentPolicy,
      });

      expect(res).not.toBe(null);
      expect(res).toBeEnabled();
    });
  });

  describe('Migrate agent action', () => {
    async function renderAndGetMigrateButton({
      agent,
      agentPolicy,
    }: {
      agent: Agent;
      agentPolicy?: AgentPolicy;
    }) {
      const { utils } = renderActions({
        agent,
        agentPolicy,
      });

      // Navigate to maintenance submenu
      const maintenanceButton = utils.queryByText('Maintenance and diagnostics');
      if (maintenanceButton) {
        await navigateToSubmenu(utils, 'Maintenance and diagnostics');
      }

      return utils.queryByTestId('migrateAgentMenuItem');
    }

    it('should render an active action button when agent isnt protected', async () => {
      mockedUseLicense.mockReturnValue({
        hasAtLeast: () => true,
      } as unknown as LicenseService);

      const res = await renderAndGetMigrateButton({
        agent: {
          active: true,
          status: 'online',
          local_metadata: { elastic: { agent: { version: '8.8.0' } } },
        } as any,
        agentPolicy: {
          is_managed: false,
          is_protected: false,
        } as AgentPolicy,
      });

      expect(res).not.toBe(null);
      expect(res).toBeEnabled();
    });

    it('should not render an active action button when agent is protected by policy', async () => {
      const { utils } = renderActions({
        agent: {
          active: true,
          status: 'online',
          local_metadata: { elastic: { agent: { version: '8.8.0' } } },
        } as any,
        agentPolicy: {
          is_managed: false,
          is_protected: true,
        } as AgentPolicy,
      });

      const maintenanceButton = utils.queryByText('Maintenance and diagnostics');
      if (maintenanceButton) {
        await navigateToSubmenu(utils, 'Maintenance and diagnostics');
        expect(utils.queryByTestId('migrateAgentMenuItem')).toBe(null);
      }
    });

    it('should not render an active action button when agent is a fleet server agent', async () => {
      const { utils } = renderActions({
        agent: {
          active: true,
          status: 'online',
          components: [{ type: 'fleet-server' }],
        } as any,
        agentPolicy: {
          is_managed: true,
          is_protected: false,
          package_policies: [{ package: { name: 'fleet_server' } }],
        } as AgentPolicy,
      });

      const maintenanceButton = utils.queryByText('Maintenance and diagnostics');
      if (maintenanceButton) {
        await navigateToSubmenu(utils, 'Maintenance and diagnostics');
        expect(utils.queryByTestId('migrateAgentMenuItem')).toBe(null);
      }
    });

    it('should not render an active action button when agent is an unsupported version', async () => {
      const { utils } = renderActions({
        agent: {
          active: true,
          status: 'online',
          agent: { version: '9.1.0' },
        } as any,
        agentPolicy: {
          is_managed: false,
          is_protected: false,
        } as AgentPolicy,
      });

      const maintenanceButton = utils.queryByText('Maintenance and diagnostics');
      if (maintenanceButton) {
        await navigateToSubmenu(utils, 'Maintenance and diagnostics');
        expect(utils.queryByTestId('migrateAgentMenuItem')).toBe(null);
      }
    });

    it('should not render action when user only has read permissions', async () => {
      mockedUseAuthz.mockReturnValue({
        fleet: {
          allAgents: false,
        },
        integrations: {},
      } as any);

      const { utils } = renderActions({
        agent: {
          active: true,
          status: 'online',
          local_metadata: { elastic: { agent: { version: '8.8.0' } } },
        } as any,
        agentPolicy: {
          is_managed: false,
          is_protected: false,
        } as AgentPolicy,
      });

      const maintenanceButton = utils.queryByText('Maintenance and diagnostics');
      if (maintenanceButton) {
        await navigateToSubmenu(utils, 'Maintenance and diagnostics');
        expect(utils.queryByTestId('migrateAgentMenuItem')).toBe(null);
      }
    });
  });

  describe('Agent privilege level change action', () => {
    async function renderAndGetChangePrivilegeLevelButton({
      agent,
      agentPolicy,
    }: {
      agent: Agent;
      agentPolicy?: AgentPolicy;
    }) {
      const { utils } = renderActions({
        agent,
        agentPolicy,
      });

      // Navigate to security submenu
      const securityButton = utils.queryByText('Security and removal');
      if (securityButton) {
        await navigateToSubmenu(utils, 'Security and removal');
      }

      return utils.queryByTestId('changeAgentPrivilegeLevelMenuItem');
    }

    it('should render an active action button when agent is eligible for privilege level change', async () => {
      const res = await renderAndGetChangePrivilegeLevelButton({
        agent: {
          active: true,
          status: 'online',
          agent: {
            version: '9.3.0',
          },
          local_metadata: { elastic: { agent: { unprivileged: false } } },
        } as any,
        agentPolicy: {
          is_managed: false,
          package_policies: [{ package: { name: 'some-integration', requires_root: false } }],
        } as AgentPolicy,
      });

      expect(res).not.toBe(null);
      expect(res).toBeEnabled();
    });

    it('should not render an action button when agent is already unprivileged', async () => {
      const res = await renderAndGetChangePrivilegeLevelButton({
        agent: {
          active: true,
          status: 'online',
          agent: {
            version: '9.3.0',
          },
          local_metadata: { elastic: { agent: { unprivileged: true } } },
        } as any,
        agentPolicy: {
          is_managed: false,
          package_policies: [{ package: { name: 'some-integration', requires_root: false } }],
        } as AgentPolicy,
      });

      expect(res).toBe(null);
    });

    it('should not render an action button when agent requires root privilege', async () => {
      const res = await renderAndGetChangePrivilegeLevelButton({
        agent: {
          active: true,
          status: 'online',
          agent: {
            version: '9.3.0',
          },
          local_metadata: { elastic: { agent: { unprivileged: false } } },
        } as any,
        agentPolicy: {
          is_managed: false,
          package_policies: [{ package: { name: 'some-integration', requires_root: true } }],
        } as AgentPolicy,
      });

      expect(res).toBe(null);
    });

    it('should not render an action button when agent is a fleet server agent', async () => {
      const res = await renderAndGetChangePrivilegeLevelButton({
        agent: {
          active: true,
          status: 'online',
          agent: {
            version: '9.3.0',
          },
          local_metadata: { elastic: { agent: { unprivileged: false } } },
        } as any,
        agentPolicy: {
          is_managed: false,
          package_policies: [{ package: { name: 'fleet_server', requires_root: false } }],
        } as AgentPolicy,
      });

      expect(res).toBe(null);
    });

    it('should not render an action button when agent is on an unsupported version', async () => {
      const res = await renderAndGetChangePrivilegeLevelButton({
        agent: {
          active: true,
          status: 'online',
          agent: {
            version: '9.1.0',
          },
          local_metadata: { elastic: { agent: { unprivileged: false } } },
        } as any,
        agentPolicy: {
          is_managed: false,
          package_policies: [{ package: { name: 'some-integration', requires_root: false } }],
        } as AgentPolicy,
      });

      expect(res).toBe(null);
    });

    it('should not render an action button when user only has read permissions', async () => {
      mockedUseAuthz.mockReturnValue({
        fleet: {
          allAgents: false,
        },
        integrations: {},
      } as any);
      const res = await renderAndGetChangePrivilegeLevelButton({
        agent: {
          active: true,
          status: 'online',
          agent: {
            version: '9.3.0',
          },
          local_metadata: { elastic: { agent: { unprivileged: false } } },
        } as any,
        agentPolicy: {
          is_managed: false,
          package_policies: [{ package: { name: 'some-integration', requires_root: false } }],
        } as AgentPolicy,
      });

      expect(res).toBe(null);
    });
  });

  describe('Uninstall agent action', () => {
    async function renderAndGetUninstallButton({
      agent,
      agentPolicy,
    }: {
      agent: Agent;
      agentPolicy?: AgentPolicy;
    }) {
      const { utils } = renderActions({
        agent,
        agentPolicy,
      });

      // Navigate to security submenu
      const securityButton = utils.queryByText('Security and removal');
      if (securityButton) {
        await navigateToSubmenu(utils, 'Security and removal');
      }

      return utils.queryByTestId('uninstallAgentMenuItem');
    }

    it('should render uninstall button when agent has policy_id', async () => {
      const res = await renderAndGetUninstallButton({
        agent: {
          active: true,
          status: 'online',
          policy_id: 'policy-1',
        } as any,
        agentPolicy: {
          is_managed: false,
        } as AgentPolicy,
      });

      expect(res).not.toBe(null);
      expect(res).toBeEnabled();
    });

    it('should not render uninstall button for agentless policy', async () => {
      const res = await renderAndGetUninstallButton({
        agent: {
          active: true,
          status: 'online',
          policy_id: 'policy-1',
        } as any,
        agentPolicy: {
          is_managed: false,
          supports_agentless: true,
        } as AgentPolicy,
      });

      expect(res).toBe(null);
    });
  });

  describe('Remote uninstall agent action', () => {
    const uninstallableMetadata = { elastic: { agent: { version: '9.7.0', uninstallable: true } } };
    const policy = { is_managed: false } as AgentPolicy;

    async function renderSecurityMenu(agent: Record<string, unknown>) {
      const { utils } = renderActions({
        agent: { active: true, status: 'online', policy_id: 'policy-1', ...agent } as any,
        agentPolicy: policy,
      });
      await navigateToSubmenu(utils, 'Security and removal');
      return utils;
    }

    it('should open the uninstall modal for an unenrolled, uninstallable agent', async () => {
      const utils = await renderSecurityMenu({
        uninstall_pending: true,
        local_metadata: uninstallableMetadata,
      });

      const item = utils.getByTestId('agentUninstallActionBtn');
      expect(item).toBeEnabled();
      expect(item).toHaveTextContent('Beta');

      fireEvent.click(item);

      expect(await utils.findByTestId('agentUninstallModal')).toBeInTheDocument();
    });

    it('should disable the action while the agent is still enrolled', async () => {
      const utils = await renderSecurityMenu({
        uninstall_pending: false,
        local_metadata: uninstallableMetadata,
      });

      expect(utils.getByTestId('agentUninstallActionBtn')).toBeDisabled();
    });

    it('should show the manual uninstall command item for agents without the flag', async () => {
      const utils = await renderSecurityMenu({
        uninstall_pending: true,
        local_metadata: { elastic: { agent: { version: '9.7.0' } } },
      });

      expect(utils.queryByTestId('agentUninstallActionBtn')).not.toBeInTheDocument();
      expect(utils.getByTestId('uninstallAgentMenuItem')).toBeInTheDocument();
    });
  });
});
