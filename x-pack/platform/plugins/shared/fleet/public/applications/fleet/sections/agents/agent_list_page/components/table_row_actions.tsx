/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState, useMemo } from 'react';

import type { Agent, AgentPolicy } from '../../../../types';
import { useLink } from '../../../../hooks';
import { HierarchicalActionsMenu } from '../../components';
import { useSingleAgentMenuItems } from '../../hooks/use_single_agent_menu_items';
import type { SingleAgentMenuCallbacks } from '../../hooks/use_single_agent_menu_items';

export const TableRowActions: React.FunctionComponent<{
  agent: Agent;
  agentPolicy?: AgentPolicy;
  onReassignClick: () => void;
  onUnenrollClick: () => void;
  onForceUnenrollClick: () => void;
  onGetUninstallCommandClick: () => void;
  onUpgradeClick: () => void;
  onAddRemoveTagsClick: (button: HTMLElement, closeMenu: () => void) => void;
  onRequestDiagnosticsClick: () => void;
  onMigrateAgentClick: () => void;
  onChangeAgentPrivilegeLevelClick: () => void;
  onViewAgentJsonClick: () => void;
  onViewAgentPolicyClick: () => void;
  onRollbackClick: () => void;
  onRestartClick: () => void;
  onUninstallActionClick: () => void;
  onRemoveCollectorClick?: () => void;
}> = ({
  agent,
  agentPolicy,
  onReassignClick,
  onUnenrollClick,
  onForceUnenrollClick,
  onGetUninstallCommandClick,
  onUpgradeClick,
  onAddRemoveTagsClick,
  onRequestDiagnosticsClick,
  onMigrateAgentClick,
  onChangeAgentPrivilegeLevelClick,
  onViewAgentJsonClick,
  onViewAgentPolicyClick,
  onRollbackClick,
  onRestartClick,
  onUninstallActionClick,
  onRemoveCollectorClick,
}) => {
  const { getHref } = useLink();
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  // Build callbacks object for the hook
  const callbacks: SingleAgentMenuCallbacks = useMemo(
    () => ({
      onViewAgentClick: () => {
        window.location.href = getHref('agent_details', { agentId: agent.id });
      },
      onAddRemoveTagsClick: (button) => onAddRemoveTagsClick(button, () => setIsMenuOpen(false)),
      onReassignClick,
      onUpgradeClick,
      onViewAgentJsonClick,
      onViewAgentPolicyClick,
      onMigrateAgentClick,
      onRequestDiagnosticsClick,
      onChangeAgentPrivilegeLevelClick,
      onUnenrollClick,
      onForceUnenrollClick,
      onUninstallClick: onGetUninstallCommandClick,
      onRollbackClick,
      onRestartClick,
      onUninstallActionClick,
      onRemoveCollectorClick,
    }),
    [
      agent.id,
      getHref,
      onAddRemoveTagsClick,
      onReassignClick,
      onUpgradeClick,
      onViewAgentJsonClick,
      onViewAgentPolicyClick,
      onMigrateAgentClick,
      onRequestDiagnosticsClick,
      onChangeAgentPrivilegeLevelClick,
      onUnenrollClick,
      onForceUnenrollClick,
      onGetUninstallCommandClick,
      onRollbackClick,
      onRestartClick,
      onUninstallActionClick,
      onRemoveCollectorClick,
    ]
  );

  const menuItems = useSingleAgentMenuItems({
    agent,
    agentPolicy,
    callbacks,
  });

  return (
    <HierarchicalActionsMenu
      items={menuItems}
      isOpen={isMenuOpen}
      onToggle={setIsMenuOpen}
      data-test-subj="agentActionsBtn"
    />
  );
};
