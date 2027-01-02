/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useState, useMemo, useCallback } from 'react';
import { EuiPortal } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';

import type { Agent, AgentPolicy } from '../../../../types';
import {
  AgentForceUnenrollModal,
  AgentUnenrollAgentModal,
  AgentRemoveCollectorModal,
  AgentReassignAgentPolicyModal,
  AgentUpgradeAgentModal,
  HierarchicalActionsMenu,
} from '../../components';
import { useSingleAgentMenuItems } from '../../hooks/use_single_agent_menu_items';
import type { SingleAgentMenuCallbacks } from '../../hooks/use_single_agent_menu_items';
import { useAgentRefresh } from '../hooks';
import { policyHasFleetServer } from '../../../../services';
import { removeVersionSuffixFromPolicyId } from '../../../../../../../common/services/version_specific_policies_utils';
import { AgentRequestDiagnosticsModal } from '../../components/agent_request_diagnostics_modal';
import {
  AgentMigrateFlyout,
  ChangeAgentPrivilegeLevelFlyout,
} from '../../agent_list_page/components';
import { UninstallCommandFlyout } from '../../../../components';
import { AgentRollbackModal } from '../../components/agent_rollback_modal';
import { AgentRestartModal } from '../../components/agent_restart_modal';
import { AgentUninstallModal } from '../../components/agent_uninstall_modal';
import { AgentPolicyYamlFlyout } from '../../../../components';

import { AgentDetailsJsonFlyout } from './agent_details_json_flyout';

export const AgentDetailsActionMenu: React.FunctionComponent<{
  agent: Agent;
  agentPolicy?: AgentPolicy;
  assignFlyoutOpenByDefault?: boolean;
  onCancelReassign?: () => void;
  onAddRemoveTagsClick: (button: HTMLElement, closeMenu: () => void) => void;
}> = memo(
  ({
    agent,
    assignFlyoutOpenByDefault = false,
    onCancelReassign,
    agentPolicy,
    onAddRemoveTagsClick,
  }) => {
    const refreshAgent = useAgentRefresh();

    // Modal/flyout state
    const [isReassignFlyoutOpen, setIsReassignFlyoutOpen] = useState(assignFlyoutOpenByDefault);
    const [isUnenrollModalOpen, setIsUnenrollModalOpen] = useState(false);
    const [isForceUnenrollModalOpen, setIsForceUnenrollModalOpen] = useState(false);
    const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
    const [isRequestDiagnosticsModalOpen, setIsRequestDiagnosticsModalOpen] = useState(false);
    const [isAgentDetailsJsonFlyoutOpen, setIsAgentDetailsJsonFlyoutOpen] = useState(false);
    const [isAgentPolicyYamlFlyoutOpen, setIsAgentPolicyYamlFlyoutOpen] = useState(false);
    const [isAgentMigrateFlyoutOpen, setIsAgentMigrateFlyoutOpen] = useState(false);
    const [isChangePrivilegeLevelFlyoutOpen, setIsChangePrivilegeLevelFlyoutOpen] = useState(false);
    const [isUninstallCommandFlyoutOpen, setIsUninstallCommandFlyoutOpen] = useState(false);
    const [isRollbackModalOpen, setIsRollbackModalOpen] = useState(false);
    const [isRestartModalOpen, setIsRestartModalOpen] = useState(false);
    const [isUninstallModalOpen, setIsUninstallModalOpen] = useState(false);
    const [isRemoveCollectorModalOpen, setIsRemoveCollectorModalOpen] = useState(false);

    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const onMenuToggle = useCallback((open: boolean) => {
      setIsMenuOpen(open);
    }, []);

    const hasFleetServer = agentPolicy && policyHasFleetServer(agentPolicy);

    const onClose = useMemo(() => {
      if (onCancelReassign) {
        return onCancelReassign;
      } else {
        return () => setIsReassignFlyoutOpen(false);
      }
    }, [onCancelReassign, setIsReassignFlyoutOpen]);

    // Build callbacks for the shared hook
    const callbacks: SingleAgentMenuCallbacks = useMemo(
      () => ({
        // No onViewAgentClick - we're already on agent details page
        onAddRemoveTagsClick: (button) => onAddRemoveTagsClick(button, () => setIsMenuOpen(false)),
        onReassignClick: () => setIsReassignFlyoutOpen(true),
        onUpgradeClick: () => setIsUpgradeModalOpen(true),
        onViewAgentJsonClick: () => setIsAgentDetailsJsonFlyoutOpen(true),
        onViewAgentPolicyClick: () => setIsAgentPolicyYamlFlyoutOpen(true),
        onMigrateAgentClick: () => setIsAgentMigrateFlyoutOpen(true),
        onRequestDiagnosticsClick: () => setIsRequestDiagnosticsModalOpen(true),
        onChangeAgentPrivilegeLevelClick: () => setIsChangePrivilegeLevelFlyoutOpen(true),
        onUnenrollClick: () => setIsUnenrollModalOpen(true),
        onForceUnenrollClick: () => setIsForceUnenrollModalOpen(true),
        onUninstallClick: () => setIsUninstallCommandFlyoutOpen(true),
        onRollbackClick: () => setIsRollbackModalOpen(true),
        onRestartClick: () => setIsRestartModalOpen(true),
        onUninstallActionClick: () => setIsUninstallModalOpen(true),
        onRemoveCollectorClick: () => setIsRemoveCollectorModalOpen(true),
      }),
      [onAddRemoveTagsClick]
    );

    // Use the shared hook for menu items
    const menuItems = useSingleAgentMenuItems({
      agent,
      agentPolicy,
      callbacks,
    });

    return (
      <>
        {isReassignFlyoutOpen && (
          <EuiPortal>
            <AgentReassignAgentPolicyModal agents={[agent]} agentCount={1} onClose={onClose} />
          </EuiPortal>
        )}
        {isUnenrollModalOpen && (
          <EuiPortal>
            <AgentUnenrollAgentModal
              agents={[agent]}
              agentCount={1}
              onClose={() => {
                setIsUnenrollModalOpen(false);
                refreshAgent();
              }}
              hasFleetServer={hasFleetServer}
            />
          </EuiPortal>
        )}
        {isForceUnenrollModalOpen && (
          <EuiPortal>
            <AgentForceUnenrollModal
              agents={[agent]}
              agentCount={1}
              onClose={() => {
                setIsForceUnenrollModalOpen(false);
                refreshAgent();
              }}
              hasFleetServer={hasFleetServer}
            />
          </EuiPortal>
        )}
        {isUpgradeModalOpen && (
          <EuiPortal>
            <AgentUpgradeAgentModal
              agents={[agent]}
              agentCount={1}
              onClose={() => {
                setIsUpgradeModalOpen(false);
                refreshAgent();
              }}
            />
          </EuiPortal>
        )}
        {isRequestDiagnosticsModalOpen && (
          <EuiPortal>
            <AgentRequestDiagnosticsModal
              agents={[agent]}
              agentCount={1}
              onClose={() => {
                setIsRequestDiagnosticsModalOpen(false);
              }}
            />
          </EuiPortal>
        )}
        {isAgentDetailsJsonFlyoutOpen && (
          <EuiPortal>
            <AgentDetailsJsonFlyout
              agent={agent}
              onClose={() => setIsAgentDetailsJsonFlyoutOpen(false)}
            />
          </EuiPortal>
        )}
        {isAgentPolicyYamlFlyoutOpen && agent.policy_id && (
          <EuiPortal>
            {/* Do NOT strip the suffix here: AgentPolicyYamlFlyout needs the raw variant id
                to render the `- v9.x` label and to fetch the correct `.fleet-policies` doc. */}
            <AgentPolicyYamlFlyout
              policyId={agent.policy_id}
              revision={agent.policy_revision}
              onClose={() => setIsAgentPolicyYamlFlyoutOpen(false)}
            />
          </EuiPortal>
        )}
        {isAgentMigrateFlyoutOpen && (
          <EuiPortal>
            <AgentMigrateFlyout
              agents={[agent]}
              agentCount={1}
              unsupportedMigrateAgents={[]}
              onClose={() => {
                setIsAgentMigrateFlyoutOpen(false);
              }}
              onSave={() => {
                setIsAgentMigrateFlyoutOpen(false);
              }}
            />
          </EuiPortal>
        )}
        {isChangePrivilegeLevelFlyoutOpen && (
          <EuiPortal>
            <ChangeAgentPrivilegeLevelFlyout
              agents={[agent]}
              agentCount={1}
              unsupportedAgents={[]}
              onClose={() => {
                setIsChangePrivilegeLevelFlyoutOpen(false);
              }}
              onSave={() => {
                setIsChangePrivilegeLevelFlyoutOpen(false);
              }}
            />
          </EuiPortal>
        )}
        {isUninstallCommandFlyoutOpen && agent.policy_id && (
          <EuiPortal>
            <UninstallCommandFlyout
              target="agent"
              policyId={removeVersionSuffixFromPolicyId(agent.policy_id)}
              onClose={() => {
                setIsUninstallCommandFlyoutOpen(false);
              }}
            />
          </EuiPortal>
        )}
        {isRollbackModalOpen && (
          <EuiPortal>
            <AgentRollbackModal
              agents={[agent]}
              agentCount={1}
              onClose={() => setIsRollbackModalOpen(false)}
            />
          </EuiPortal>
        )}
        {isRestartModalOpen && (
          <EuiPortal>
            <AgentRestartModal
              agents={[agent]}
              agentCount={1}
              onClose={() => {
                setIsRestartModalOpen(false);
                refreshAgent();
              }}
            />
          </EuiPortal>
        )}
        {isUninstallModalOpen && (
          <EuiPortal>
            <AgentUninstallModal
              agents={[agent]}
              agentCount={1}
              onClose={() => {
                setIsUninstallModalOpen(false);
                refreshAgent();
              }}
            />
          </EuiPortal>
        )}
        {isRemoveCollectorModalOpen && (
          <EuiPortal>
            <AgentRemoveCollectorModal
              agents={[agent]}
              agentCount={1}
              onClose={() => {
                setIsRemoveCollectorModalOpen(false);
                refreshAgent();
              }}
            />
          </EuiPortal>
        )}
        <HierarchicalActionsMenu
          items={menuItems}
          isOpen={isMenuOpen}
          onToggle={onMenuToggle}
          anchorPosition="downLeft"
          button={{
            props: {
              iconType: 'chevronSingleDown',
              iconSide: 'right',
              color: 'primary',
            },
            children: (
              <FormattedMessage
                id="xpack.fleet.agentDetails.actionsButton"
                defaultMessage="Actions"
              />
            ),
          }}
          data-test-subj="agentActionsBtn"
        />
      </>
    );
  }
);
