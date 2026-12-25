/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import type { Agent, AgentPolicy } from '../../../types';
import { ExperimentalFeaturesService } from '../../../services';
import type { LicenseService } from '../../../../../../common/services';
import { useAuthz } from '../../../../../hooks/use_authz';
import { useLicense } from '../../../../../hooks/use_license';
import { createFleetTestRendererMock } from '../../../../../mock';

import { useSingleAgentMenuItems } from './use_single_agent_menu_items';
import type { SingleAgentMenuCallbacks } from './use_single_agent_menu_items';

jest.mock('../../../../../services/experimental_features');
jest.mock('../../../../../hooks/use_authz');
jest.mock('../../../../../hooks/use_license');

const mockedExperimentalFeaturesService = jest.mocked(ExperimentalFeaturesService);
const mockedUseAuthz = jest.mocked(useAuthz);
const mockedUseLicense = useLicense as jest.MockedFunction<typeof useLicense>;

const mockCallbacks: SingleAgentMenuCallbacks = {
  onViewAgentClick: jest.fn(),
  onAddRemoveTagsClick: jest.fn(),
  onReassignClick: jest.fn(),
  onUpgradeClick: jest.fn(),
  onViewAgentJsonClick: jest.fn(),
  onMigrateAgentClick: jest.fn(),
  onRequestDiagnosticsClick: jest.fn(),
  onChangeAgentPrivilegeLevelClick: jest.fn(),
  onUnenrollClick: jest.fn(),
  onForceUnenrollClick: jest.fn(),
  onUninstallClick: jest.fn(),
  onUninstallActionClick: jest.fn(),
  onRollbackClick: jest.fn(),
  onRestartClick: jest.fn(),
  onViewAgentPolicyClick: jest.fn(),
};

function createMockAgent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: 'agent-1',
    active: true,
    status: 'online',
    local_metadata: { elastic: { agent: { version: '8.8.0' } } },
    ...overrides,
  } as Agent;
}

function createMockAgentPolicy(overrides: Partial<AgentPolicy> = {}): AgentPolicy {
  return {
    id: 'policy-1',
    is_managed: false,
    ...overrides,
  } as AgentPolicy;
}

describe('useSingleAgentMenuItems', () => {
  const renderer = createFleetTestRendererMock();

  beforeEach(() => {
    jest.clearAllMocks();
    mockedExperimentalFeaturesService.get.mockReturnValue({
      enableAgentPrivilegeLevelChange: true,
    } as any);
    mockedUseLicense.mockReturnValue({
      hasAtLeast: () => true,
    } as unknown as LicenseService);
    mockedUseAuthz.mockReturnValue({
      fleet: {
        all: true,
        readAgents: true,
        allAgents: true,
      },
      integrations: {},
    } as any);
  });

  describe('Basic structure', () => {
    it('should return menu items array', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      expect(Array.isArray(result.current)).toBe(true);
      expect(result.current.length).toBeGreaterThan(0);
    });

    it('should include View agent item when onViewAgentClick is provided', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const viewAgentItem = result.current.find((item) => item.id === 'view-agent');
      expect(viewAgentItem).toBeDefined();
    });

    it('should NOT include View agent item when onViewAgentClick is not provided', () => {
      const callbacksWithoutViewAgent = { ...mockCallbacks, onViewAgentClick: undefined };
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy(),
          callbacks: callbacksWithoutViewAgent,
        })
      );

      const viewAgentItem = result.current.find((item) => item.id === 'view-agent');
      expect(viewAgentItem).toBeUndefined();
    });

    it('should always include View agent JSON item in maintenance submenu', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const maintenance = result.current.find((item) => item.id === 'maintenance');
      expect(maintenance).toBeDefined();
      const viewJsonItem = maintenance?.children?.find((item) => item.id === 'view-json');
      expect(viewJsonItem).toBeDefined();
    });
  });

  describe('Top-level action items', () => {
    it('should include tags, reassign, and upgrade when user has privileges and policy is not managed', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy({ is_managed: false }),
          callbacks: mockCallbacks,
        })
      );

      expect(result.current.find((item) => item.id === 'tags')).toBeDefined();
      expect(result.current.find((item) => item.id === 'reassign')).toBeDefined();
      expect(result.current.find((item) => item.id === 'upgrade')).toBeDefined();
    });

    it('should NOT include tags, reassign, and upgrade when policy is managed', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy({ is_managed: true }),
          callbacks: mockCallbacks,
        })
      );

      expect(result.current.find((item) => item.id === 'tags')).toBeUndefined();
      expect(result.current.find((item) => item.id === 'reassign')).toBeUndefined();
      expect(result.current.find((item) => item.id === 'upgrade')).toBeUndefined();
    });

    it('should NOT include tags, reassign, and upgrade when user lacks fleet.allAgents', () => {
      mockedUseAuthz.mockReturnValue({
        fleet: {
          allAgents: false,
          readAgents: true,
        },
        integrations: {},
      } as any);

      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      expect(result.current.find((item) => item.id === 'tags')).toBeUndefined();
      expect(result.current.find((item) => item.id === 'reassign')).toBeUndefined();
      expect(result.current.find((item) => item.id === 'upgrade')).toBeUndefined();
    });
  });

  describe('Submenu groups', () => {
    it('should include Upgrade management submenu when user has privileges and agent is upgradeable', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent({
            local_metadata: { elastic: { agent: { version: '8.8.0', upgradeable: true } } },
          }),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const upgradeManagement = result.current.find((item) => item.id === 'upgrade-management');
      expect(upgradeManagement).toBeDefined();
      expect(upgradeManagement?.children).toBeDefined();
    });

    it('should NOT include Upgrade management submenu when agent is not upgradeable and not stuck in updating', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent({
            local_metadata: { elastic: { agent: { version: '8.8.0', upgradeable: false } } },
          }),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const upgradeManagement = result.current.find((item) => item.id === 'upgrade-management');
      expect(upgradeManagement).toBeUndefined();
    });

    it('should include Upgrade management submenu when agent is actively upgrading', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent({
            status: 'updating',
            upgrade_started_at: new Date().toISOString(),
            local_metadata: { elastic: { agent: { version: '8.8.0', upgradeable: false } } },
          }),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const upgradeManagement = result.current.find((item) => item.id === 'upgrade-management');
      expect(upgradeManagement).toBeDefined();
      expect(upgradeManagement?.children).toBeDefined();
    });

    it('should disable rollback when agent is upgrading', () => {
      mockedExperimentalFeaturesService.get.mockReturnValue({
        enableAgentPrivilegeLevelChange: true,
        enableAgentRollback: true,
      } as any);

      const validUntil = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent({
            status: 'updating',
            upgrade_started_at: new Date().toISOString(),
            upgrade_details: {
              state: 'UPG_DOWNLOADING',
              target_version: '8.9.0',
              action_id: 'action-1',
            },
            upgrade: { rollbacks: [{ valid_until: validUntil, version: '8.7.0' }] },
            local_metadata: { elastic: { agent: { version: '8.8.0', upgradeable: true } } },
          }),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const upgradeManagement = result.current.find((item) => item.id === 'upgrade-management');
      const rollbackItem = upgradeManagement?.children?.find((item) => item.id === 'rollback');
      expect(rollbackItem).toBeDefined();
      expect(rollbackItem?.disabled).toBe(true);
    });

    it('should enable rollback when agent is in upgrade watching state', () => {
      mockedExperimentalFeaturesService.get.mockReturnValue({
        enableAgentPrivilegeLevelChange: true,
        enableAgentRollback: true,
      } as any);

      const validUntil = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent({
            status: 'updating',
            upgrade_started_at: new Date().toISOString(),
            upgrade_details: {
              state: 'UPG_WATCHING',
              target_version: '8.9.0',
              action_id: 'action-1',
            },
            upgrade: { rollbacks: [{ valid_until: validUntil, version: '8.7.0' }] },
            local_metadata: { elastic: { agent: { version: '8.9.0', upgradeable: true } } },
          }),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const upgradeManagement = result.current.find((item) => item.id === 'upgrade-management');
      const rollbackItem = upgradeManagement?.children?.find((item) => item.id === 'rollback');
      expect(rollbackItem).toBeDefined();
      expect(rollbackItem?.disabled).toBe(false);
    });

    it('should enable rollback when agent is not upgrading and has valid rollback', () => {
      mockedExperimentalFeaturesService.get.mockReturnValue({
        enableAgentPrivilegeLevelChange: true,
        enableAgentRollback: true,
      } as any);

      const validUntil = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent({
            upgrade: { rollbacks: [{ valid_until: validUntil, version: '8.7.0' }] },
            local_metadata: { elastic: { agent: { version: '8.8.0', upgradeable: true } } },
          }),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const upgradeManagement = result.current.find((item) => item.id === 'upgrade-management');
      const rollbackItem = upgradeManagement?.children?.find((item) => item.id === 'rollback');
      expect(rollbackItem).toBeDefined();
      expect(rollbackItem?.disabled).toBe(false);
    });

    it('should include Maintenance and diagnostics submenu', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy({ is_protected: false }),
          callbacks: mockCallbacks,
        })
      );

      const maintenance = result.current.find((item) => item.id === 'maintenance');
      expect(maintenance).toBeDefined();
      expect(maintenance?.children).toBeDefined();
    });

    it('should include Security and removal submenu when user has privileges', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const security = result.current.find((item) => item.id === 'security');
      expect(security).toBeDefined();
      expect(security?.children).toBeDefined();
    });
  });

  describe('Diagnostics action', () => {
    it('should include diagnostics in maintenance submenu when user has readAgents', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const maintenance = result.current.find((item) => item.id === 'maintenance');
      const diagnostics = maintenance?.children?.find((item) => item.id === 'diagnostics');
      expect(diagnostics).toBeDefined();
    });

    it('should NOT include diagnostics when user lacks readAgents', () => {
      mockedUseAuthz.mockReturnValue({
        fleet: {
          allAgents: true,
          readAgents: false,
        },
        integrations: {},
      } as any);

      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const maintenance = result.current.find((item) => item.id === 'maintenance');
      const diagnostics = maintenance?.children?.find((item) => item.id === 'diagnostics');
      expect(diagnostics).toBeUndefined();
    });
  });

  describe('View agent policy action', () => {
    it('should enable view agent policy when user can read integration policies', () => {
      mockedUseAuthz.mockReturnValue({
        fleet: {
          readAgents: true,
          readAgentPolicies: true,
        },
        integrations: {
          readIntegrationPolicies: true,
        },
      } as any);

      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent({ policy_id: 'policy-1' }),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const maintenance = result.current.find((item) => item.id === 'maintenance');
      const viewPolicy = maintenance?.children?.find((item) => item.id === 'view-agent-policy');
      expect(viewPolicy?.disabled).toBe(false);
      expect(viewPolicy?.toolTipContent).toBeUndefined();
    });

    it('should disable view agent policy when user cannot read integration policies', () => {
      mockedUseAuthz.mockReturnValue({
        fleet: {
          readAgents: true,
          readAgentPolicies: true,
        },
        integrations: {
          readIntegrationPolicies: false,
        },
      } as any);

      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent({ policy_id: 'policy-1' }),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const maintenance = result.current.find((item) => item.id === 'maintenance');
      const viewPolicy = maintenance?.children?.find((item) => item.id === 'view-agent-policy');
      expect(viewPolicy?.disabled).toBe(true);
      expect(viewPolicy?.toolTipContent).toBeDefined();
    });
  });

  describe('Migrate action', () => {
    it('should include migrate in maintenance submenu for eligible agent', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent({
            local_metadata: { elastic: { agent: { version: '8.8.0' } } },
          }),
          agentPolicy: createMockAgentPolicy({ is_protected: false }),
          callbacks: mockCallbacks,
        })
      );

      const maintenance = result.current.find((item) => item.id === 'maintenance');
      const migrate = maintenance?.children?.find((item) => item.id === 'migrate');
      expect(migrate).toBeDefined();
    });

    it('should NOT include migrate for protected policy', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy({ is_protected: true }),
          callbacks: mockCallbacks,
        })
      );

      const maintenance = result.current.find((item) => item.id === 'maintenance');
      const migrate = maintenance?.children?.find((item) => item.id === 'migrate');
      expect(migrate).toBeUndefined();
    });
  });

  describe('Unenroll action', () => {
    it('should include unenroll in security submenu for non-managed policy', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy({ is_managed: false }),
          callbacks: mockCallbacks,
        })
      );

      const security = result.current.find((item) => item.id === 'security');
      const unenroll = security?.children?.find((item) => item.id === 'unenroll');
      expect(unenroll).toBeDefined();
    });

    it('should NOT include unenroll for managed policy', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy({ is_managed: true }),
          callbacks: mockCallbacks,
        })
      );

      const security = result.current.find((item) => item.id === 'security');
      // Security submenu might not exist at all for managed policies
      if (security) {
        const unenroll = security?.children?.find((item) => item.id === 'unenroll');
        expect(unenroll).toBeUndefined();
      }
    });

    it('should always label the unenroll item "Unenroll agent", even with an unenroll pending', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent({ unenrollment_started_at: '2026-11-02T14:02:00Z' }),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const security = result.current.find((item) => item.id === 'security');
      const unenroll = security?.children?.find((item) => item.id === 'unenroll');
      const { getByText } = renderer.render(<>{unenroll?.name}</>);

      expect(getByText('Unenroll agent')).toBeInTheDocument();
    });

    it('should not disable the unenroll item when an unenroll is pending, but explain why', () => {
      // Disabling would strand healthy agents: a replace-token re-enrolment leaves a stale
      // `unenrollment_started_at` behind, so the predicate is true for agents that are fine.
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent({ unenrollment_started_at: '2026-11-02T14:02:00Z' }),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const security = result.current.find((item) => item.id === 'security');
      const unenroll = security?.children?.find((item) => item.id === 'unenroll');

      expect(unenroll?.disabled).toBe(false);
      expect(unenroll?.toolTipContent).toBeDefined();
    });

    it('should not claim the unenroll was unacknowledged for an agent pending uninstall', () => {
      // The agent did acknowledge its unenroll: it is waiting for the follow-up uninstall.
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent({
            unenrollment_started_at: '2026-11-02T14:02:00Z',
            uninstall_pending: true,
          }),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const security = result.current.find((item) => item.id === 'security');
      const unenroll = security?.children?.find((item) => item.id === 'unenroll');

      expect(unenroll?.toolTipContent).toBeUndefined();
    });

    it('should not explain anything when no unenroll is pending', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const security = result.current.find((item) => item.id === 'security');
      const unenroll = security?.children?.find((item) => item.id === 'unenroll');

      expect(unenroll?.toolTipContent).toBeUndefined();
    });

    it('should not treat an acknowledged unenroll as pending', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent({
            unenrollment_started_at: '2026-11-02T14:02:00Z',
            unenrolled_at: '2026-11-02T14:03:11Z',
          }),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const security = result.current.find((item) => item.id === 'security');
      const unenroll = security?.children?.find((item) => item.id === 'unenroll');

      expect(unenroll?.toolTipContent).toBeUndefined();
    });
  });

  describe('Force unenroll action', () => {
    it('should include force unenroll in security submenu for non-managed policy', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy({ is_managed: false }),
          callbacks: mockCallbacks,
        })
      );

      const security = result.current.find((item) => item.id === 'security');
      const forceUnenroll = security?.children?.find((item) => item.id === 'force-unenroll');
      const { getByText } = renderer.render(<>{forceUnenroll?.name}</>);

      expect(getByText('Force unenroll')).toBeInTheDocument();
    });

    it('should NOT include force unenroll for managed policy', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy({ is_managed: true }),
          callbacks: mockCallbacks,
        })
      );

      const security = result.current.find((item) => item.id === 'security');
      expect(security?.children?.find((item) => item.id === 'force-unenroll')).toBeUndefined();
    });

    it('should stay enabled when an unenroll is pending', () => {
      // This is the case force unenroll exists for, so it must not be gated on it.
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent({ unenrollment_started_at: '2026-11-02T14:02:00Z' }),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const security = result.current.find((item) => item.id === 'security');
      const forceUnenroll = security?.children?.find((item) => item.id === 'force-unenroll');

      expect(forceUnenroll?.disabled).toBe(false);
    });

    it('should stay available for an agent whose policy no longer exists', () => {
      // An undefined `agentPolicy` usually means the policy was not joined into the list, not that
      // it is gone, so the item must not depend on it. A genuinely orphaned agent is a different
      // case: the modal sends `revoke`, and only `force` tolerates a missing policy server-side.
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: undefined,
          callbacks: mockCallbacks,
        })
      );

      const security = result.current.find((item) => item.id === 'security');
      const forceUnenroll = security?.children?.find((item) => item.id === 'force-unenroll');

      expect(forceUnenroll).toBeDefined();
      expect(forceUnenroll?.disabled).toBe(false);
    });

    it('should call onForceUnenrollClick when clicked', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const security = result.current.find((item) => item.id === 'security');
      const forceUnenroll = security?.children?.find((item) => item.id === 'force-unenroll');
      forceUnenroll?.onClick?.({} as React.MouseEvent);

      expect(mockCallbacks.onForceUnenrollClick).toHaveBeenCalled();
      expect(mockCallbacks.onUnenrollClick).not.toHaveBeenCalled();
    });
  });

  describe('Uninstall action', () => {
    it('should include uninstall when agent has policy_id', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent({ policy_id: 'policy-1' }),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const security = result.current.find((item) => item.id === 'security');
      const uninstall = security?.children?.find((item) => item.id === 'uninstall');
      expect(uninstall).toBeDefined();
    });

    it('should NOT include uninstall for agentless policy', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent({ policy_id: 'policy-1' }),
          agentPolicy: createMockAgentPolicy({ supports_agentless: true }),
          callbacks: mockCallbacks,
        })
      );

      const security = result.current.find((item) => item.id === 'security');
      const uninstall = security?.children?.find((item) => item.id === 'uninstall');
      expect(uninstall).toBeUndefined();
    });
  });

  describe('Privilege level change action', () => {
    it('should include privilege change when feature flag is enabled and agent is eligible', () => {
      mockedExperimentalFeaturesService.get.mockReturnValue({
        enableAgentPrivilegeLevelChange: true,
      } as any);

      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent({
            agent: { id: 'agent-1', version: '9.3.0' },
            local_metadata: { elastic: { agent: { unprivileged: false } } },
          }),
          agentPolicy: createMockAgentPolicy({
            package_policies: [
              { package: { name: 'some-integration', requires_root: false } },
            ] as any,
          }),
          callbacks: mockCallbacks,
        })
      );

      const security = result.current.find((item) => item.id === 'security');
      const privilegeChange = security?.children?.find((item) => item.id === 'remove-root');
      expect(privilegeChange).toBeDefined();
    });

    it('should NOT include privilege change when feature flag is disabled', () => {
      mockedExperimentalFeaturesService.get.mockReturnValue({
        enableAgentPrivilegeLevelChange: false,
      } as any);

      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent({
            agent: { id: 'agent-1', version: '9.3.0' },
            local_metadata: { elastic: { agent: { unprivileged: false } } },
          }),
          agentPolicy: createMockAgentPolicy({
            package_policies: [
              { package: { name: 'some-integration', requires_root: false } },
            ] as any,
          }),
          callbacks: mockCallbacks,
        })
      );

      const security = result.current.find((item) => item.id === 'security');
      const privilegeChange = security?.children?.find((item) => item.id === 'remove-root');
      expect(privilegeChange).toBeUndefined();
    });
  });

  describe('Restart action', () => {
    const restartSupportedAgent = (overrides: Partial<Agent> = {}) =>
      createMockAgent({
        local_metadata: { elastic: { agent: { version: '9.6.0' } } },
        ...overrides,
      });

    it('should enable restart when the agent has no pending restart', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: restartSupportedAgent(),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const restartItem = result.current.find((item) => item.id === 'restart');
      expect(restartItem).toBeDefined();
      expect(restartItem?.disabled).toBe(false);
      expect(restartItem?.toolTipContent).toBeUndefined();
    });

    it('should disable restart with a tooltip when the agent has a pending restart', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: restartSupportedAgent({
            pending_restart: { action_id: 'action-1', created_at: '2026-11-06T10:00:00.000Z' },
          }),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      const restartItem = result.current.find((item) => item.id === 'restart');
      expect(restartItem?.disabled).toBe(true);
      expect(restartItem?.toolTipContent).toBeDefined();
    });
  });

  describe('Callback invocations', () => {
    it('should wire up callbacks correctly', () => {
      const { result } = renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent: createMockAgent(),
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      );

      // View agent JSON callback (in maintenance submenu)
      const maintenance = result.current.find((item) => item.id === 'maintenance');
      const viewJsonItem = maintenance?.children?.find((item) => item.id === 'view-json');
      expect(viewJsonItem?.onClick).toBeDefined();
    });
  });

  it('should return only one menu item (view-json) for OPAMP agent', () => {
    const { result } = renderer.renderHook(() =>
      useSingleAgentMenuItems({
        agent: createMockAgent({ type: 'OPAMP' }),
        agentPolicy: createMockAgentPolicy(),
        callbacks: mockCallbacks,
      })
    );
    expect(result.current).toHaveLength(1);
    expect(result.current[0].id).toBe('view-json');
  });

  describe('Uninstall agent', () => {
    const uninstallableMetadata = { elastic: { agent: { version: '9.7.0', uninstallable: true } } };

    const getSecurityChildren = (items: ReturnType<typeof useSingleAgentMenuItems>) =>
      items.find((item) => item.id === 'security')?.children ?? [];

    const renderItems = (agent: Agent) =>
      renderer.renderHook(() =>
        useSingleAgentMenuItems({
          agent,
          agentPolicy: createMockAgentPolicy(),
          callbacks: mockCallbacks,
        })
      ).result.current;

    it('shows the manual uninstall command item for agents without the uninstallable flag', () => {
      const children = getSecurityChildren(
        renderItems(createMockAgent({ policy_id: 'policy-1', uninstall_pending: true }))
      );

      expect(children.find((item) => item.id === 'uninstall')).toBeDefined();
      expect(children.find((item) => item.id === 'uninstall-action')).toBeUndefined();
    });

    it('shows an enabled remote uninstall item for an unenrolled, uninstallable agent', () => {
      const children = getSecurityChildren(
        renderItems(
          createMockAgent({
            policy_id: 'policy-1',
            uninstall_pending: true,
            local_metadata: uninstallableMetadata,
          })
        )
      );

      const item = children.find((child) => child.id === 'uninstall-action');
      expect(item).toBeDefined();
      expect(item?.disabled).toBe(false);
      expect(item?.toolTipContent).toBeUndefined();

      item?.onClick?.({} as any);
      expect(mockCallbacks.onUninstallActionClick).toHaveBeenCalledTimes(1);
      expect(mockCallbacks.onUninstallClick).not.toHaveBeenCalled();
    });

    it('keeps the manual uninstall command next to the remote item, even while the agent is still enrolled', () => {
      const children = getSecurityChildren(
        renderItems(
          createMockAgent({
            policy_id: 'policy-1',
            active: true,
            uninstall_pending: false,
            local_metadata: uninstallableMetadata,
          })
        )
      );

      expect(children.find((child) => child.id === 'uninstall-action')?.disabled).toBe(true);
      const manual = children.find((child) => child.id === 'uninstall');
      expect(manual).toBeDefined();
      expect(manual?.disabled).toBe(false);

      manual?.onClick?.({} as any);
      expect(mockCallbacks.onUninstallClick).toHaveBeenCalledTimes(1);
      expect(mockCallbacks.onUninstallActionClick).not.toHaveBeenCalled();
    });

    it('disables the remote uninstall item with a tooltip while the agent is still enrolled', () => {
      const children = getSecurityChildren(
        renderItems(
          createMockAgent({
            policy_id: 'policy-1',
            uninstall_pending: false,
            local_metadata: uninstallableMetadata,
          })
        )
      );

      const item = children.find((child) => child.id === 'uninstall-action');
      expect(item?.disabled).toBe(true);
      expect(item?.toolTipContent).toBeDefined();
    });

    it('disables the remote uninstall item for unprivileged agents', () => {
      const children = getSecurityChildren(
        renderItems(
          createMockAgent({
            policy_id: 'policy-1',
            uninstall_pending: true,
            local_metadata: {
              elastic: { agent: { version: '9.7.0', uninstallable: true, unprivileged: true } },
            },
          })
        )
      );

      const item = children.find((child) => child.id === 'uninstall-action');
      expect(item?.disabled).toBe(true);
      expect(item?.toolTipContent).toBeDefined();
    });

    it('does not show any uninstall item for an agent without a policy', () => {
      const children = getSecurityChildren(
        renderItems(
          createMockAgent({ uninstall_pending: true, local_metadata: uninstallableMetadata })
        )
      );

      expect(children.find((child) => child.id === 'uninstall-action')).toBeUndefined();
      expect(children.find((child) => child.id === 'uninstall')).toBeUndefined();
    });
  });

  it('should label the view-json item "View collector JSON" for OPAMP agent', () => {
    const { result } = renderer.renderHook(() =>
      useSingleAgentMenuItems({
        agent: createMockAgent({ type: 'OPAMP' }),
        agentPolicy: createMockAgentPolicy(),
        callbacks: mockCallbacks,
      })
    );
    const viewJson = result.current.find((item) => item.id === 'view-json');
    expect(viewJson?.['data-test-subj']).toBe('viewAgentDetailsJsonBtn');

    const { getByText, queryByText } = renderer.render(<>{viewJson?.name}</>);
    expect(getByText('View collector JSON')).toBeInTheDocument();
    expect(queryByText('View agent JSON')).not.toBeInTheDocument();
  });
});
