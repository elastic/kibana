/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { ActionType } from '@kbn/actions-types';
import { NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { useKibana } from '../../../hooks/use_kibana';
import { useConnectorsByType } from '../../../data/sandbox_connectors/use_connectors_by_type';
import { useAgentConnectors } from '../../../data/sandbox_connectors/use_agent_connectors';
import { useAddConnectorFlyout } from './use_add_connector_flyout';
import { ConnectorTypeRow, getCreateConnectorDisabledReason } from './connector_type_row';
import { getSourceCardItem } from './source_card_item';
import { SandboxConnectorsError } from './sandbox_connectors_error';

export function AddConnectorFlyout({
  onClose,
  ebtElement = NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
}: {
  onClose: () => void;
  /** Where the flyout was opened from, for click tracking. */
  ebtElement?: string;
}): React.ReactElement {
  const { application, triggersActionsUi } = useKibana().services;
  const { groups, isLoading, error, typesError, refetch } = useConnectorsByType();
  const { assignedIds, assign, unassign, canEditAgent, updatingId } = useAgentConnectors();
  // Rows are expanded by type id. A connector created here is assigned without a toast, so its row
  // opens to show it as Enabled.
  const [openTypeIds, setOpenTypeIds] = useState<ReadonlySet<string>>(new Set());
  const [creatingTypeId, setCreatingTypeId] = useState<string | undefined>();
  const setTypeOpen = useCallback((typeId: string, isOpen: boolean) => {
    setOpenTypeIds((current) => {
      const next = new Set(current);
      if (isOpen) next.add(typeId);
      else next.delete(typeId);
      return next;
    });
  }, []);
  const onCreated = useCallback(() => {
    if (creatingTypeId) setTypeOpen(creatingTypeId, true);
  }, [creatingTypeId, setTypeOpen]);
  const { openAdd, addFlyout } = useAddConnectorFlyout({ onCreated });
  const startCreate = (actionType: ActionType) => {
    setCreatingTypeId(actionType.id);
    openAdd(actionType);
  };
  const [search, setSearch] = useState('');
  const titleId = useGeneratedHtmlId({ prefix: 'nightshiftAddConnectorFlyout' });

  const canCreate = application.capabilities.actions?.save === true && canEditAgent;
  const query = search.trim().toLowerCase();

  const shown = useMemo(
    () =>
      groups.map((group) => {
        if (!query) return group;
        const item = triggersActionsUi
          ? getSourceCardItem({
              actionType: group.actionType,
              actionTypeRegistry: triggersActionsUi.actionTypeRegistry,
            })
          : undefined;
        const typeMatches = (item?.name ?? group.actionType.name).toLowerCase().includes(query);
        return {
          ...group,
          connectors: typeMatches
            ? group.connectors
            : group.connectors.filter(({ name }) => name.toLowerCase().includes(query)),
        };
      }),
    [groups, query, triggersActionsUi]
  );

  return (
    <>
      <EuiFlyout
        onClose={onClose}
        size="m"
        aria-labelledby={titleId}
        data-test-subj="nightshiftAddConnectorFlyout"
      >
        <EuiFlyoutHeader hasBorder>
          <EuiTitle size="m">
            <h2 id={titleId}>
              {i18n.translate('xpack.nightshift.addConnectorFlyout.title', {
                defaultMessage: 'Add connector',
              })}
            </h2>
          </EuiTitle>
        </EuiFlyoutHeader>
        <EuiFlyoutBody>
          <EuiFieldSearch
            fullWidth
            placeholder={i18n.translate('xpack.nightshift.addConnectorFlyout.searchPlaceholder', {
              defaultMessage: 'Search',
            })}
            aria-label={i18n.translate('xpack.nightshift.addConnectorFlyout.searchLabel', {
              defaultMessage: 'Search connectors',
            })}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            data-test-subj="nightshiftAddConnectorFlyoutSearch"
          />
          <EuiSpacer size="m" />
          {isLoading ? (
            <EuiLoadingSpinner size="m" />
          ) : error ? (
            <SandboxConnectorsError
              title={
                typesError
                  ? i18n.translate('xpack.nightshift.addConnectorFlyout.loadError', {
                      defaultMessage: 'Could not load the connector types.',
                    })
                  : undefined
              }
              onRetry={refetch}
              data-test-subj="nightshiftAddConnectorFlyoutError"
            />
          ) : triggersActionsUi ? (
            <EuiFlexGroup direction="column" gutterSize="s">
              {shown.map((group) => (
                <EuiFlexItem key={group.actionType.id} grow={false}>
                  <ConnectorTypeRow
                    group={group}
                    item={getSourceCardItem({
                      actionType: group.actionType,
                      actionTypeRegistry: triggersActionsUi.actionTypeRegistry,
                    })}
                    createDisabledReason={getCreateConnectorDisabledReason({
                      actionType: group.actionType,
                      canCreate,
                    })}
                    ebtElement={ebtElement}
                    onCreate={() => startCreate(group.actionType)}
                    isOpen={openTypeIds.has(group.actionType.id)}
                    onToggleOpen={(isOpen) => setTypeOpen(group.actionType.id, isOpen)}
                    assignedIds={assignedIds}
                    isSearching={query.length > 0}
                    canToggle={canEditAgent}
                    updatingId={updatingId}
                    onToggle={(connector, enable) =>
                      enable ? assign(connector) : unassign(connector)
                    }
                  />
                </EuiFlexItem>
              ))}
            </EuiFlexGroup>
          ) : null}
        </EuiFlyoutBody>
      </EuiFlyout>
      {addFlyout}
    </>
  );
}
