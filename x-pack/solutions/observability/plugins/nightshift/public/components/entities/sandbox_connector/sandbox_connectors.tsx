/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButtonIcon,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiLoadingSpinner,
  EuiPopover,
  EuiText,
  EuiToolTip,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { KbnInfoCallout } from '@kbn/ui-callout';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import type { SandboxConnector } from '@kbn/nightshift-investigations-plugin/common';
import {
  NIGHTSHIFT_EBT_ACTIONS,
  NIGHTSHIFT_EBT_DETAILS,
  NIGHTSHIFT_EBT_ELEMENTS,
} from '../../../common/ebt_constants';
import { isHttpNotFoundError } from '../../../common/http_error';
import { useKibana } from '../../../hooks/use_kibana';
import { useFetchSandboxConnectors } from '../../../data/sandbox_connectors/use_fetch_sandbox_connectors';
import {
  noAgentPermissionReason,
  useAgentConnectors,
} from '../../../data/sandbox_connectors/use_agent_connectors';
import { useScans, useStartScan, useStopScan } from '../../../data/source_scan/use_scans';
import { useCopyInstructions } from '../../../chat/use_copy_instructions';
import { useAskNightshiftMessage } from '../../../pages/knowledge/wiki/use_ask_nightshift';
import { connectorGraphPath } from '../../../common/ownership_urls';
import {
  askAboutSource,
  ConnectorScanActions,
  ConnectorScanLine,
  connectorTypeLabel,
  scanSourceOf,
} from './connector_scan';
import { useEditConnector } from './use_edit_connector';
import { getConnectorTypeIcon } from './connector_type_icon';
import { SandboxConnectorsError } from './sandbox_connectors_error';

export const preconfiguredTooltip = i18n.translate(
  'xpack.nightshift.sandboxConnectors.preconfigured',
  { defaultMessage: 'This connector is configured in kibana.yml and cannot be changed here.' }
);

export const deleteNoPermissionTooltip = i18n.translate(
  'xpack.nightshift.sandboxConnectors.deleteNoPermission',
  { defaultMessage: 'You need permission to delete connectors.' }
);

const CONNECTORS_MANAGEMENT_PATH = '/insightsAndAlerting/triggersActionsConnectors';

/** Actions menu linking to the Stack Management connectors page, for users allowed to see connectors. */
export function ManageConnectorsMenu(): React.ReactElement | null {
  const { application } = useKibana().services;
  const [isOpen, setIsOpen] = useState(false);
  if (!application.capabilities.actions?.show) return null;
  const menuLabel = i18n.translate('xpack.nightshift.sandboxConnectors.menuLabel', {
    defaultMessage: 'Connector actions',
  });
  return (
    <EuiPopover
      aria-label={menuLabel}
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      anchorPosition="downRight"
      button={
        <EuiToolTip content={menuLabel} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="ellipsis"
            color="text"
            onClick={() => setIsOpen((open) => !open)}
            aria-label={menuLabel}
            data-test-subj="nightshiftConnectorsMenuButton"
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.OPEN_CONNECTORS_MENU,
              element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
            })}
          />
        </EuiToolTip>
      }
    >
      <EuiContextMenuPanel
        items={[
          <EuiContextMenuItem
            key="manage"
            href={application.getUrlForApp('management', { path: CONNECTORS_MANAGEMENT_PATH })}
            target="_blank"
            onClick={() => setIsOpen(false)}
            data-test-subj="nightshiftManageConnectorsLink"
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.MANAGE_CONNECTORS,
              element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
            })}
          >
            {i18n.translate('xpack.nightshift.sandboxConnectors.manageLink', {
              defaultMessage: 'Open in Stack Management',
            })}
          </EuiContextMenuItem>,
        ]}
      />
    </EuiPopover>
  );
}

/**
 * The connectors assigned to the investigation agent, one row each: name opening the connector,
 * its type, and the action to disable it for Nightshift.
 */
export function SandboxConnectorsTable(): React.ReactElement | null {
  const { application, triggersActionsUi } = useKibana().services;
  const registry = triggersActionsUi?.actionTypeRegistry;
  const { data, error, isLoading, refetch } = useFetchSandboxConnectors();
  const agent = useAgentConnectors();
  const { canEdit, openEdit, editFlyout } = useEditConnector();
  const { canEditAgent, unassign, updatingId } = agent;
  const { connectors: scans } = useScans();
  const { start, isStarting } = useStartScan();
  const { stop } = useStopScan();
  const ask = useAskNightshiftMessage();
  const copy = useCopyInstructions();

  const columns = useMemo((): Array<EuiBasicTableColumn<SandboxConnector>> => {
    const modelOf = (typeId: string) => (registry?.has(typeId) ? registry.get(typeId) : undefined);
    return [
      {
        field: 'name',
        name: i18n.translate('xpack.nightshift.sandboxConnectors.nameColumn', {
          defaultMessage: 'Name',
        }),
        width: '22%',
        truncateText: true,
        render: (name: string, connector) => (
          <EuiFlexGroup
            gutterSize="s"
            alignItems="center"
            wrap={false}
            responsive={false}
            css={{ minWidth: 0, flexWrap: 'nowrap' }}
          >
            <EuiFlexItem grow={false} css={{ flexShrink: 0 }}>
              <EuiIcon
                type={getConnectorTypeIcon(connector.connector_type_id, registry)}
                size="m"
                aria-hidden={true}
              />
            </EuiFlexItem>
            <EuiFlexItem
              grow
              css={{
                minWidth: 0,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              <span
                title={name}
                css={{
                  display: 'block',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {canEdit ? (
                  <EuiLink
                    onClick={() => openEdit(connector)}
                    data-test-subj={`nightshiftConnectorName-${connector.id}`}
                    {...getEbtProps({
                      action: NIGHTSHIFT_EBT_ACTIONS.EDIT_CONNECTOR,
                      element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
                    })}
                  >
                    {name}
                  </EuiLink>
                ) : (
                  name
                )}
              </span>
            </EuiFlexItem>
            {connector.is_preconfigured && (
              <EuiFlexItem grow={false} css={{ flexShrink: 0 }}>
                <EuiBadge color="hollow">
                  {i18n.translate('xpack.nightshift.sandboxConnectors.preconfiguredBadge', {
                    defaultMessage: 'Preconfigured',
                  })}
                </EuiBadge>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        ),
      },
      {
        name: i18n.translate('xpack.nightshift.sandboxConnectors.statusColumn', {
          defaultMessage: 'Status',
        }),
        truncateText: true,
        render: (connector: SandboxConnector) => (
          <ConnectorScanLine
            connector={connector}
            scan={scans.find((entry) => entry.connector_id === connector.id)}
            onRescan={() => {
              const source = scanSourceOf(connector);
              if (source) start(source, connector.id);
            }}
          />
        ),
      },
      {
        field: 'connector_type_id',
        name: i18n.translate('xpack.nightshift.sandboxConnectors.typeColumn', {
          defaultMessage: 'Type',
        }),
        width: '12%',
        truncateText: true,
        render: (typeId: string, connector: SandboxConnector) =>
          connectorTypeLabel(connector, modelOf(typeId)?.actionTypeTitle),
      },
      {
        name: i18n.translate('xpack.nightshift.sandboxConnectors.actionsColumn', {
          defaultMessage: 'Actions',
        }),
        width: '170px',
        align: 'right',
        render: (connector: SandboxConnector) => {
          const disableLabel = i18n.translate('xpack.nightshift.sandboxConnectors.disableAction', {
            defaultMessage: 'Disable {name} for Elastic nightshift',
            values: { name: connector.name },
          });
          const source = scanSourceOf(connector);
          const scan = scans.find((entry) => entry.connector_id === connector.id);
          return (
            <EuiFlexGroup gutterSize="none" responsive={false} justifyContent="flexEnd">
              <EuiFlexItem grow={false}>
                <ConnectorScanActions
                  connector={connector}
                  source={source}
                  scan={scan}
                  isBusy={isStarting}
                  onAsk={{
                    onTalk: ask
                      ? () => {
                          // The graph of what this connector found first, so the agent's finds
                          // show up there as they are written.
                          application.navigateToApp(NIGHTSHIFT_APP_ID, {
                            path: connectorGraphPath(connector.id),
                          });
                          ask(askAboutSource(connector.name));
                        }
                      : undefined,
                    onCopy: () => copy(askAboutSource(connector.name), 'general'),
                  }}
                  onRescan={() => source && start(source, connector.id)}
                  onStop={() => scan && stop(scan.latest)}
                />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiToolTip
                  content={
                    canEditAgent
                      ? i18n.translate('xpack.nightshift.sandboxConnectors.disableTooltip', {
                          defaultMessage: 'Disable for Elastic nightshift',
                        })
                      : noAgentPermissionReason
                  }
                  disableScreenReaderOutput
                >
                  <EuiButtonIcon
                    iconType="trash"
                    color="danger"
                    aria-label={disableLabel}
                    isLoading={updatingId === connector.id}
                    isDisabled={!canEditAgent}
                    onClick={() => unassign(connector)}
                    data-test-subj={`nightshiftConnectorRemove-${connector.id}`}
                    {...getEbtProps({
                      action: NIGHTSHIFT_EBT_ACTIONS.TOGGLE_SANDBOX_CONNECTOR,
                      element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
                      detail: NIGHTSHIFT_EBT_DETAILS.DISABLE,
                    })}
                  />
                </EuiToolTip>
              </EuiFlexItem>
            </EuiFlexGroup>
          );
        },
      },
    ];
  }, [
    copy,
    canEdit,
    canEditAgent,
    updatingId,
    openEdit,
    registry,
    unassign,
    scans,
    start,
    stop,
    isStarting,
    ask,
    application,
  ]);

  if (isLoading || agent.isLoading) return <EuiLoadingSpinner size="m" />;
  if (agent.error && isHttpNotFoundError(agent.error)) {
    return (
      <KbnInfoCallout
        announceOnMount
        size="s"
        title={i18n.translate('xpack.nightshift.sandboxConnectors.notEnabledTitle', {
          defaultMessage: 'Elastic nightshift is not enabled in this space yet.',
        })}
        data-test-subj="nightshiftSandboxConnectorsNotEnabled"
      >
        <EuiLink
          href={application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: '/?onboarding=1' })}
          data-test-subj="nightshiftSandboxConnectorsEnableLink"
        >
          {i18n.translate('xpack.nightshift.sandboxConnectors.notEnabledLink', {
            defaultMessage: 'Enable it from the nightshift onboarding to connect tools.',
          })}
        </EuiLink>
      </KbnInfoCallout>
    );
  }
  if (error || agent.error) {
    return (
      <SandboxConnectorsError
        onRetry={() => {
          if (error) void refetch();
          if (agent.error) agent.refetch();
        }}
      />
    );
  }
  if (!data) return null;
  const assigned = data.connectors.filter(({ id }) => agent.assignedIds.includes(id));
  if (assigned.length === 0) {
    return (
      <EuiText size="s" color="subdued" data-test-subj="nightshiftSandboxConnectorsEmpty">
        <p>
          {i18n.translate('xpack.nightshift.sandboxConnectors.empty', {
            defaultMessage:
              'No connectors yet. Create one or add an existing connector, and the investigation agent can use it from its sandbox.',
          })}
        </p>
      </EuiText>
    );
  }
  return (
    <>
      <EuiBasicTable
        items={assigned}
        columns={columns}
        rowHeader="name"
        tableLayout="fixed"
        tableCaption={i18n.translate('xpack.nightshift.sandboxConnectors.tableCaption', {
          defaultMessage: 'Sandbox connectors',
        })}
        data-test-subj="nightshiftSandboxConnectorsTable"
      />
      {editFlyout}
    </>
  );
}
