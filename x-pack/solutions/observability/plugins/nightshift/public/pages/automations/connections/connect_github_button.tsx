/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButton, EuiToolTip } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { useAddConnectorFlyout } from '../../../components/entities/sandbox_connector/use_add_connector_flyout';
import { useConnectorsByType } from '../../../data/sandbox_connectors/use_connectors_by_type';
import { findGithubGroup } from './use_automation_connections';

const noPermissionReason = i18n.translate(
  'xpack.nightshift.automations.connections.github.noPermission',
  {
    defaultMessage: 'You need permission to create connectors and to edit the investigation agent.',
  }
);

const connectLabel = i18n.translate('xpack.nightshift.automations.connections.github.connect', {
  defaultMessage: 'Connect GitHub',
});

const useLabel = i18n.translate('xpack.nightshift.automations.connections.github.use', {
  defaultMessage: 'Use GitHub connector',
});

interface ConnectGithubButtonProps {
  size?: 's' | 'xs';
  fill?: boolean;
  label?: string;
}

export const ConnectGithubButton = ({
  size = 's',
  fill = false,
  label,
}: ConnectGithubButtonProps): React.ReactElement | null => {
  const { groups, agent } = useConnectorsByType();
  const { assign, updatingId, canEditAgent, hasConnectorsAllPrivileges } = agent;
  const { openAdd, addFlyout, isAvailable } = useAddConnectorFlyout();

  const group = findGithubGroup(groups);
  if (!group || !isAvailable) return null;

  const existing = group.connectors[0];
  const canConnect = hasConnectorsAllPrivileges && canEditAgent;
  const onClick = () => (existing ? assign(existing) : openAdd(group.actionType));

  const button = (
    <EuiButton
      size={size}
      fill={fill}
      iconType="logoGithub"
      isDisabled={!canConnect}
      isLoading={existing != null && updatingId === existing.id}
      onClick={onClick}
      data-test-subj="nightshiftAutomationConnectGithubButton"
      {...getEbtProps({
        action: NIGHTSHIFT_EBT_ACTIONS.OPEN_ADD_SANDBOX_CONNECTOR,
        element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_FORM,
      })}
    >
      {label ?? (existing ? useLabel : connectLabel)}
    </EuiButton>
  );

  return (
    <>
      {canConnect ? button : <EuiToolTip content={noPermissionReason}>{button}</EuiToolTip>}
      {addFlyout}
    </>
  );
};
