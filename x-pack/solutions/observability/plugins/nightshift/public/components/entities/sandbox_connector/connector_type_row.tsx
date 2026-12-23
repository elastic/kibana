/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiSpacer,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { checkActionTypeEnabled } from '@kbn/alerts-ui-shared/src/check_action_type_enabled';
import type { ActionType } from '@kbn/actions-types';
import type { SandboxConnector } from '@kbn/nightshift-investigations-plugin/common';
import {
  NIGHTSHIFT_EBT_ACTIONS,
  NIGHTSHIFT_EBT_DETAILS,
  NIGHTSHIFT_EBT_ELEMENTS,
} from '../../../common/ebt_constants';
import { useIsMobile } from '../../../hooks/use_is_mobile';
import type { ConnectorTypeGroup } from '../../../data/sandbox_connectors/use_connectors_by_type';
import { noAgentPermissionReason } from '../../../data/sandbox_connectors/use_agent_connectors';
import { ToolRow, ToolRowList, ToolRowListItem } from '../../ui/tool_row';
import type { getSourceCardItem } from './source_card_item';

const noPermissionReason = i18n.translate('xpack.nightshift.addConnectorFlyout.noPermission', {
  defaultMessage: 'You need permission to create connectors and to edit the investigation agent.',
});

const createLabel = i18n.translate('xpack.nightshift.addConnectorFlyout.createButton', {
  defaultMessage: 'Create connector',
});

/** Why "Create connector" is off for a type, or undefined when the user can create one. */
export const getCreateConnectorDisabledReason = ({
  actionType,
  canCreate,
}: {
  actionType: ActionType;
  canCreate: boolean;
}): string | undefined => {
  if (!canCreate) return noPermissionReason;
  const enabledCheck = checkActionTypeEnabled(actionType);
  return enabledCheck.isEnabled ? undefined : enabledCheck.message;
};

/**
 * A connector type on one line: its connectors inside, to enable or disable for Nightshift, and
 * "Create connector" on the right.
 */
export function ConnectorTypeRow({
  group: { actionType, connectors },
  item,
  createDisabledReason,
  onCreate,
  isOpen,
  onToggleOpen,
  assignedIds,
  canToggle,
  updatingId,
  onToggle,
  isSearching,
  ebtElement = NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
  detail,
  badge,
}: {
  group: ConnectorTypeGroup;
  item: ReturnType<typeof getSourceCardItem>;
  createDisabledReason?: string;
  onCreate: () => void;
  isOpen: boolean;
  onToggleOpen: (isOpen: boolean) => void;
  assignedIds: string[];
  canToggle: boolean;
  updatingId: string | undefined;
  onToggle: (connector: SandboxConnector, enable: boolean) => void;
  isSearching: boolean;
  /** Where the row is on screen, for click tracking. */
  ebtElement?: string;
  /** Replaces the connector count under the name. */
  detail?: string;
  badge?: React.ReactNode;
}): React.ReactElement {
  const isMobile = useIsMobile();
  const hasConnectors = connectors.length > 0;

  const createClickTag = {
    action: NIGHTSHIFT_EBT_ACTIONS.OPEN_ADD_SANDBOX_CONNECTOR,
    element: ebtElement,
    detail: actionType.id,
  };
  const createButton = isMobile ? (
    <EuiToolTip
      position="top"
      content={createDisabledReason ?? createLabel}
      disableScreenReaderOutput={createDisabledReason === undefined}
    >
      <EuiButtonIcon
        display="base"
        color="text"
        iconType="plus"
        isDisabled={createDisabledReason !== undefined}
        onClick={onCreate}
        aria-label={`${createLabel}: ${item.name}`}
        data-test-subj={`${actionType.id}-create`}
        {...getEbtProps(createClickTag)}
      />
    </EuiToolTip>
  ) : (
    <EuiButton
      size="s"
      color="text"
      iconType="plus"
      isDisabled={createDisabledReason !== undefined}
      onClick={onCreate}
      aria-label={`${createLabel}: ${item.name}`}
      data-test-subj={`${actionType.id}-create`}
      {...getEbtProps(createClickTag)}
    >
      {createLabel}
    </EuiButton>
  );
  const createAction =
    createDisabledReason === undefined || isMobile ? (
      createButton
    ) : (
      <EuiToolTip position="top" content={createDisabledReason}>
        {createButton}
      </EuiToolTip>
    );

  return (
    <ToolRow
      iconType={item.iconClass}
      name={item.name}
      detail={
        detail ??
        i18n.translate('xpack.nightshift.addConnectorFlyout.connectorCount', {
          defaultMessage: '{count, plural, one {# connector} other {# connectors}}',
          values: { count: connectors.length },
        })
      }
      badge={badge}
      action={createAction}
      isOpen={isSearching || isOpen}
      onToggleOpen={onToggleOpen}
      data-test-subj={`${actionType.id}-row`}
      toggleTestSubj={`${actionType.id}-toggle`}
      detailTestSubj={`${actionType.id}-count`}
      footer={
        isMobile && createDisabledReason !== undefined ? (
          <>
            <EuiSpacer size="s" />
            <EuiText
              size="xs"
              color="subdued"
              data-test-subj={`${actionType.id}-createDisabledReason`}
            >
              {createDisabledReason}
            </EuiText>
          </>
        ) : undefined
      }
    >
      {hasConnectors && (
        <ToolRowList data-test-subj={`${actionType.id}-connectors`}>
          {connectors.map((connector) => {
            const isEnabled = assignedIds.includes(connector.id);
            const isUpdating = updatingId === connector.id;
            const toggle = isEnabled ? (
              <EuiButtonEmpty
                size="s"
                color="success"
                iconType="check"
                isLoading={isUpdating}
                isDisabled={!canToggle}
                onClick={() => onToggle(connector, false)}
                aria-label={i18n.translate('xpack.nightshift.addConnectorFlyout.disableAction', {
                  defaultMessage: 'Disable {name}',
                  values: { name: connector.name },
                })}
                data-test-subj={`nightshiftConnectorEnabled-${connector.id}`}
                {...getEbtProps({
                  action: NIGHTSHIFT_EBT_ACTIONS.TOGGLE_SANDBOX_CONNECTOR,
                  element: ebtElement,
                  detail: NIGHTSHIFT_EBT_DETAILS.DISABLE,
                })}
              >
                {i18n.translate('xpack.nightshift.addConnectorFlyout.enabledLabel', {
                  defaultMessage: 'Enabled',
                })}
              </EuiButtonEmpty>
            ) : (
              <EuiButtonEmpty
                size="s"
                isLoading={isUpdating}
                isDisabled={!canToggle}
                onClick={() => onToggle(connector, true)}
                aria-label={i18n.translate('xpack.nightshift.addConnectorFlyout.enableAction', {
                  defaultMessage: 'Enable {name}',
                  values: { name: connector.name },
                })}
                data-test-subj={`nightshiftConnectorEnable-${connector.id}`}
                {...getEbtProps({
                  action: NIGHTSHIFT_EBT_ACTIONS.TOGGLE_SANDBOX_CONNECTOR,
                  element: ebtElement,
                  detail: NIGHTSHIFT_EBT_DETAILS.ENABLE,
                })}
              >
                {i18n.translate('xpack.nightshift.addConnectorFlyout.enableLabel', {
                  defaultMessage: 'Enable',
                })}
              </EuiButtonEmpty>
            );
            return (
              <ToolRowListItem
                key={connector.id}
                label={connector.name}
                action={
                  canToggle ? (
                    toggle
                  ) : (
                    <EuiToolTip position="top" content={noAgentPermissionReason}>
                      {toggle}
                    </EuiToolTip>
                  )
                }
                data-test-subj={`nightshiftConnectorRow-${connector.id}`}
              />
            );
          })}
        </ToolRowList>
      )}
    </ToolRow>
  );
}
