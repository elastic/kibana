/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import React from 'react';
import { EuiBetaBadge, EuiFlexGroup, EuiFlexItem, EuiIcon } from '@elastic/eui';
import { FormattedMessage, FormattedRelative } from '@kbn/i18n-react';

import {
  LICENSE_FOR_AGENT_MIGRATION,
  LICENSE_FOR_AGENT_ROLLBACK,
} from '../../../../../../common/constants';
import {
  isAgentEligibleForMigration,
  isAgentEligibleForPrivilegeLevelChange,
  isAgentRequestDiagnosticsSupported,
  getAgentUninstallIneligibleReason,
  isAgentRestartSupported,
  isAgentUninstallCapable,
  isAgentUpgradeBlockingRollback,
  isAgentUpgrading,
} from '../../../../../../common/services';
import {
  hasPendingUnenroll,
  isStuckInUpdating,
} from '../../../../../../common/services/agent_status';

import type { Agent, AgentPolicy } from '../../../types';
import {
  useAuthz,
  useLicense,
  useRestartAgentAction,
  useUninstallAgentAction,
} from '../../../hooks';
import { ExperimentalFeaturesService, isAgentUpgradeable } from '../../../services';

import type { MenuItem } from '../components/hierarchical_actions_menu';

/**
 * Callbacks interface for single-agent menu actions
 */
export interface SingleAgentMenuCallbacks {
  /** Optional - only used in table row to navigate to agent details */
  onViewAgentClick?: () => void;
  onAddRemoveTagsClick: (button: HTMLElement) => void;
  onReassignClick: () => void;
  onUpgradeClick: () => void;
  onViewAgentJsonClick: () => void;
  onViewAgentPolicyClick: () => void;
  onMigrateAgentClick: () => void;
  onRequestDiagnosticsClick: () => void;
  onChangeAgentPrivilegeLevelClick: () => void;
  onUnenrollClick: () => void;
  onForceUnenrollClick: () => void;
  onUninstallClick: () => void;
  onUninstallActionClick: () => void;
  onRollbackClick: () => void;
  onRestartClick: () => void;
  onRemoveCollectorClick?: () => void;
}

export interface UseSingleAgentMenuItemsOptions {
  agent: Agent;
  agentPolicy?: AgentPolicy;
  callbacks: SingleAgentMenuCallbacks;
}

/**
 * Hook to generate standardized menu items for single-agent actions.
 * Used by both table row actions and agent details page actions menu.
 */
export function useSingleAgentMenuItems({
  agent,
  agentPolicy,
  callbacks,
}: UseSingleAgentMenuItemsOptions): MenuItem[] {
  const authz = useAuthz();
  const licenseService = useLicense();
  const { isRestartAgentActionEnabled } = useRestartAgentAction();
  const { isUninstallAgentActionEnabled } = useUninstallAgentAction();

  const isAgentless = agentPolicy?.supports_agentless === true;
  const isAgentUpdating = isStuckInUpdating(agent);
  const hasFleetAllPrivileges = authz.fleet.allAgents;
  const agentPrivilegeLevelChangeEnabled =
    ExperimentalFeaturesService.get().enableAgentPrivilegeLevelChange;
  const agentRollbackEnabled = ExperimentalFeaturesService.get().enableAgentRollback;

  const agentHasValidRollback = useMemo(() => {
    const rollbacks = agent.upgrade?.rollbacks;
    if (!Array.isArray(rollbacks) || rollbacks.length === 0) {
      return false;
    }
    return rollbacks.some(({ valid_until }) => new Date(valid_until).getTime() > Date.now());
  }, [agent.upgrade]);

  const menuItems = useMemo(() => {
    const items: MenuItem[] = [];

    const viewAgentJsonMenuItem: MenuItem = {
      id: 'view-json',
      name: (
        <FormattedMessage
          id="xpack.fleet.agentList.viewAgentDetailsJsonText"
          defaultMessage="View agent JSON"
        />
      ),
      icon: 'code',
      onClick: () => {
        callbacks.onViewAgentJsonClick();
      },
      'data-test-subj': 'viewAgentDetailsJsonBtn',
    };

    if (agent.type === 'OPAMP') {
      items.push({
        ...viewAgentJsonMenuItem,
        name: (
          <FormattedMessage
            id="xpack.fleet.agentList.viewCollectorDetailsJsonText"
            defaultMessage="View collector JSON"
          />
        ),
      });
      if (hasFleetAllPrivileges && callbacks.onRemoveCollectorClick) {
        items.push({
          id: 'remove-collector',
          name: (
            <FormattedMessage
              id="xpack.fleet.agentList.removeCollectorOneButton"
              defaultMessage="Remove collector"
            />
          ),
          icon: 'trash',
          iconColor: 'danger',
          disabled: !agent.active,
          onClick: () => {
            callbacks.onRemoveCollectorClick?.();
          },
          'data-test-subj': 'agentRemoveCollectorBtn',
        });
      }
      return items;
    }

    // View agent - only shown when onViewAgentClick is provided (table row context)
    if (callbacks.onViewAgentClick) {
      items.push({
        id: 'view-agent',
        name: (
          <FormattedMessage id="xpack.fleet.agentList.viewActionText" defaultMessage="View agent" />
        ),
        icon: 'inspect',
        onClick: () => {
          callbacks.onViewAgentClick?.();
        },
      });
    }

    // Agentless agents are managed by Elastic: no action is available for them
    if (isAgentless) {
      return items;
    }

    // Top-level (common-use) items (only if has privileges and not managed)
    if (hasFleetAllPrivileges && !agentPolicy?.is_managed) {
      items.push(
        {
          id: 'tags',
          name: (
            <FormattedMessage
              id="xpack.fleet.agentList.addRemoveTagsActionText"
              defaultMessage="Add / remove tags"
            />
          ),
          icon: 'tag',
          disabled: !agent.active,
          keepMenuOpen: true,
          onClick: (event) => {
            callbacks.onAddRemoveTagsClick((event.target as Element).closest('button')!);
          },
        },
        {
          id: 'reassign',
          name: (
            <FormattedMessage
              id="xpack.fleet.agentList.reassignActionText"
              defaultMessage="Assign to new policy"
            />
          ),
          icon: 'pencil',
          disabled: !agent.active && !agentPolicy,
          onClick: () => {
            callbacks.onReassignClick();
          },
        },
        {
          id: 'upgrade',
          name: (
            <FormattedMessage
              id="xpack.fleet.agentList.upgradeOneButton"
              defaultMessage="Upgrade agent"
            />
          ),
          icon: 'refresh',
          disabled: !isAgentUpgradeable(agent),
          onClick: () => {
            callbacks.onUpgradeClick();
          },
          'data-test-subj': 'upgradeBtn',
        },
        ...(isRestartAgentActionEnabled
          ? [
              {
                id: 'restart',
                name: (
                  <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                    <EuiFlexItem grow={false}>
                      <FormattedMessage
                        id="xpack.fleet.agentList.restartOneButton"
                        defaultMessage="Restart agent"
                      />
                    </EuiFlexItem>
                    <EuiFlexItem grow={false}>
                      <EuiBetaBadge label="Beta" size="s" />
                    </EuiFlexItem>
                  </EuiFlexGroup>
                ),
                icon: 'refresh',
                disabled: !isAgentRestartSupported(agent) || !!agent.pending_restart,
                toolTipContent: agent.pending_restart ? (
                  <FormattedMessage
                    id="xpack.fleet.agentList.restartPendingTooltip"
                    defaultMessage="A restart was requested {requestedAt} and is waiting for the agent to pick it up."
                    values={{
                      requestedAt: <FormattedRelative value={agent.pending_restart.created_at} />,
                    }}
                  />
                ) : undefined,
                onClick: () => {
                  callbacks.onRestartClick();
                },
                'data-test-subj': 'agentRestartBtn',
              } as MenuItem,
            ]
          : [])
      );
    }

    // Upgrade management submenu - conditionally shown if the user has privileges and the agent is upgradeable or actively upgrading
    if (hasFleetAllPrivileges && (isAgentUpgradeable(agent) || isAgentUpgrading(agent))) {
      items.push({
        id: 'upgrade-management',
        name: (
          <FormattedMessage
            id="xpack.fleet.agentList.upgradeManagement"
            defaultMessage="Upgrade management"
          />
        ),
        panelTitle: 'Upgrade management',
        children: [
          {
            id: 'restart-upgrade',
            name: (
              <FormattedMessage
                id="xpack.fleet.agentList.restartUpgradeOneButton"
                defaultMessage="Restart upgrade"
              />
            ),
            icon: 'refresh',
            disabled: !isAgentUpdating,
            onClick: () => {
              callbacks.onUpgradeClick();
            },
            'data-test-subj': 'restartUpgradeBtn',
          },
          ...(agentRollbackEnabled
            ? [
                {
                  id: 'rollback',
                  name: (
                    <FormattedMessage
                      id="xpack.fleet.agentList.rollbackOneButton"
                      defaultMessage="Roll back"
                    />
                  ),
                  icon: 'clockCounter',
                  disabled:
                    !agentHasValidRollback ||
                    isAgentUpgradeBlockingRollback(agent) ||
                    !licenseService.hasAtLeast(LICENSE_FOR_AGENT_ROLLBACK),
                  onClick: () => {
                    callbacks.onRollbackClick();
                  },
                  'data-test-subj': 'rollbackBtn',
                },
              ]
            : []),
        ],
      });
    }

    // Maintenance and diagnostics submenu - always shown since View agent JSON is always available
    const maintenanceSubmenu: MenuItem = {
      id: 'maintenance',
      name: (
        <FormattedMessage
          id="xpack.fleet.agentList.maintenanceAndDiagnostics"
          defaultMessage="Maintenance and diagnostics"
        />
      ),
      panelTitle: 'Maintenance and diagnostics',
      children: [
        // View agent policy - available when agent has a policy
        {
          id: 'view-agent-policy',
          name: (
            <FormattedMessage
              id="xpack.fleet.agentList.viewAgentPolicyText"
              defaultMessage="View agent policy"
            />
          ),
          icon: 'inspect',
          disabled: !authz.integrations.readIntegrationPolicies || !agent.policy_id,
          toolTipContent: !authz.integrations.readIntegrationPolicies ? (
            <FormattedMessage
              id="xpack.fleet.agentList.viewAgentPolicyDisabledTooltip"
              defaultMessage="Agent policies and Integrations 'Read' privileges are required to view the policy."
            />
          ) : undefined,
          onClick: () => {
            callbacks.onViewAgentPolicyClick();
          },
          'data-test-subj': 'viewAgentPolicyBtn',
        },
        viewAgentJsonMenuItem,
      ],
    };

    // Migrate agent - only shown if the user has privileges and the agent is eligible for migration
    if (authz.fleet.allAgents && isAgentEligibleForMigration(agent, agentPolicy)) {
      maintenanceSubmenu.children!.push({
        id: 'migrate',
        name: (
          <FormattedMessage
            id="xpack.fleet.agentList.migrateAgentActionText"
            defaultMessage="Migrate agent"
          />
        ),
        icon: 'cluster',
        disabled: !agent.active || !licenseService.hasAtLeast(LICENSE_FOR_AGENT_MIGRATION),
        onClick: () => {
          callbacks.onMigrateAgentClick();
        },
        'data-test-subj': 'migrateAgentMenuItem',
      });
    }

    // Request diagnostics
    if (authz.fleet.readAgents) {
      maintenanceSubmenu.children!.push({
        id: 'diagnostics',
        name: (
          <FormattedMessage
            id="xpack.fleet.agentList.diagnosticsOneButton"
            defaultMessage="Request diagnostics .zip"
          />
        ),
        icon: 'download',
        disabled: !isAgentRequestDiagnosticsSupported(agent),
        onClick: () => {
          callbacks.onRequestDiagnosticsClick();
        },
        'data-test-subj': 'requestAgentDiagnosticsBtn',
      });
    }

    items.push(maintenanceSubmenu);

    // Security and removal submenu
    const securityChildren: MenuItem[] = [];

    // Remove root privilege
    if (
      authz.fleet.allAgents &&
      isAgentEligibleForPrivilegeLevelChange(agent, agentPolicy) &&
      agentPrivilegeLevelChangeEnabled
    ) {
      securityChildren.push({
        id: 'remove-root',
        name: (
          <FormattedMessage
            id="xpack.fleet.agentList.changeAgentPrivilegeLevelActionText"
            defaultMessage="Remove root privilege"
          />
        ),
        icon: 'lock',
        disabled: !agent.active,
        onClick: () => {
          callbacks.onChangeAgentPrivilegeLevelClick();
        },
        'data-test-subj': 'changeAgentPrivilegeLevelMenuItem',
      });
    }

    // Unenroll and Uninstall agent
    if (hasFleetAllPrivileges && !agentPolicy?.is_managed) {
      const pendingUnenroll = hasPendingUnenroll(agent);
      const unenrollLabel = (
        <FormattedMessage
          id="xpack.fleet.agentList.unenrollOneButton"
          defaultMessage="Unenroll agent"
        />
      );

      securityChildren.push({
        id: 'unenroll',
        // When an unenroll is already outstanding, flag it without disabling the item: the
        // predicate is also true for healthy agents (a replace-token re-enrolment leaves a stale
        // `unenrollment_started_at`), and a wrong disable would push people to the forced path.
        name: pendingUnenroll ? (
          <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
            <EuiFlexItem grow={false}>{unenrollLabel}</EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiIcon type="info" size="s" aria-hidden={true} />
            </EuiFlexItem>
          </EuiFlexGroup>
        ) : (
          unenrollLabel
        ),
        toolTipContent: pendingUnenroll ? (
          <FormattedMessage
            id="xpack.fleet.agentList.pendingUnenrollTooltip"
            defaultMessage="An unenroll request was sent {requestedAt} and the agent has not acknowledged it. Use Force unenroll to mark it Unenrolled without waiting."
            values={{
              requestedAt: <FormattedRelative value={agent.unenrollment_started_at} />,
            }}
          />
        ) : undefined,
        icon: 'trash',
        iconColor: 'danger',
        disabled: !agent.active,
        onClick: () => {
          callbacks.onUnenrollClick();
        },
        'data-test-subj': 'agentUnenrollBtn',
      });

      securityChildren.push({
        id: 'force-unenroll',
        name: (
          <FormattedMessage
            id="xpack.fleet.agentList.forceUnenrollOneButton"
            defaultMessage="Force unenroll"
          />
        ),
        icon: 'crossCircle',
        iconColor: 'danger',
        // Deliberately not gated on `pendingUnenroll`: an unenroll that will never be
        // acknowledged is the main reason to reach for this.
        disabled: !agent.active,
        onClick: () => {
          callbacks.onForceUnenrollClick();
        },
        'data-test-subj': 'agentForceUnenrollBtn',
      });

      // Uninstall agent: schedule the remote uninstall for agents advertising support for it. The
      // manual uninstall command stays available too, as the way out for an agent that is offline,
      // stuck or not yet unenrolled, and as the only option for agents without support.
      if (agent.policy_id) {
        const isRemoteUninstallAvailable =
          isUninstallAgentActionEnabled && isAgentUninstallCapable(agent);
        if (isRemoteUninstallAvailable) {
          const ineligibleReason = getAgentUninstallIneligibleReason(agent);
          securityChildren.push({
            id: 'uninstall-action',
            name: (
              <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                <EuiFlexItem grow={false}>
                  <FormattedMessage
                    id="xpack.fleet.agentList.uninstallOneButton"
                    defaultMessage="Uninstall agent"
                  />
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiBetaBadge label="Beta" size="s" />
                </EuiFlexItem>
              </EuiFlexGroup>
            ),
            icon: 'minusCircle',
            iconColor: 'danger',
            disabled: ineligibleReason !== undefined,
            toolTipContent: ineligibleReason ? (
              <FormattedMessage
                id="xpack.fleet.agentList.uninstallDisabledTooltip"
                defaultMessage="{reason, select, not_unenrolled {Unenroll this agent before you uninstall it.} unprivileged {Unprivileged agents can't be uninstalled remotely.} other {This agent can't be uninstalled remotely.}}"
                values={{ reason: ineligibleReason }}
              />
            ) : undefined,
            onClick: () => {
              callbacks.onUninstallActionClick();
            },
            'data-test-subj': 'agentUninstallActionBtn',
          });
        }
        securityChildren.push({
          id: 'uninstall',
          name: isRemoteUninstallAvailable ? (
            <FormattedMessage
              id="xpack.fleet.agentList.showUninstallCommand"
              defaultMessage="Show uninstall command"
            />
          ) : (
            <FormattedMessage
              id="xpack.fleet.agentList.getUninstallCommand"
              defaultMessage="Uninstall agent"
            />
          ),
          icon: 'minusCircle',
          iconColor: 'danger',
          disabled: !agent.active,
          onClick: () => {
            callbacks.onUninstallClick();
          },
          'data-test-subj': 'uninstallAgentMenuItem',
        });
      }
    }

    if (securityChildren.length > 0) {
      items.push({
        id: 'security',
        name: (
          <FormattedMessage
            id="xpack.fleet.agentList.securityAndRemoval"
            defaultMessage="Security and removal"
          />
        ),
        panelTitle: 'Security and removal',
        children: securityChildren,
      });
    }

    return items;
  }, [
    callbacks,
    hasFleetAllPrivileges,
    isAgentless,
    agentPolicy,
    agent,
    authz.fleet.allAgents,
    authz.fleet.readAgents,
    agentPrivilegeLevelChangeEnabled,
    isAgentUpdating,
    agentRollbackEnabled,
    agentHasValidRollback,
    licenseService,
    authz.integrations.readIntegrationPolicies,
    isRestartAgentActionEnabled,
    isUninstallAgentActionEnabled,
  ]);

  return menuItems;
}
