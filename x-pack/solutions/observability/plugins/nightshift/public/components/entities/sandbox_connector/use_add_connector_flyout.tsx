/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type React from 'react';
import { useMemo, useState } from 'react';
import { noop } from 'lodash';
import type { ActionType } from '@kbn/actions-types';
import { useKibana } from '../../../hooks/use_kibana';
import { useRefreshSandboxConnectors } from '../../../data/sandbox_connectors/use_fetch_sandbox_connectors';
import {
  useAgentConnectors,
  type ConnectorRef,
} from '../../../data/sandbox_connectors/use_agent_connectors';
import { getInitialSandboxConnector } from './initial_sandbox_connector';

const EXTERNAL_ELASTICSEARCH_TYPE_ID = '.elasticsearch';

// The investigation agent only needs the connector's credentials, so its actions are hidden.
const getElasticsearchFlyoutProps = (actionType: ActionType) =>
  actionType.id === EXTERNAL_ELASTICSEARCH_TYPE_ID ? { hiddenSections: ['actions' as const] } : {};

export function useAddConnectorFlyout({
  onCreated,
}: {
  onCreated?: (connector: ConnectorRef) => void;
} = {}): {
  isAvailable: boolean;
  openAdd: (actionType: ActionType) => void;
  addFlyout: React.ReactNode;
} {
  const { triggersActionsUi } = useKibana().services;
  const { assign } = useAgentConnectors();
  const refresh = useRefreshSandboxConnectors();
  const [addingType, setAddingType] = useState<ActionType | undefined>();

  const addFlyout = useMemo(() => {
    if (!addingType || !triggersActionsUi) return null;
    return triggersActionsUi.getAddConnectorFlyout({
      initialConnector: getInitialSandboxConnector(addingType),
      onClose: () => setAddingType(undefined),
      hideSuccessToast: true,
      // Nightshift runs autonomously as a service account with no user profile, so per-user
      // credentials (such as OAuth authorization code) cannot be used in the sandbox.
      authMode: 'shared',
      ...getElasticsearchFlyoutProps(addingType),
      onTestConnector: noop,
      onConnectorCreated: (connector) => {
        assign(connector);
        refresh();
        onCreated?.(connector);
      },
    });
  }, [assign, onCreated, refresh, triggersActionsUi, addingType]);

  return { isAvailable: triggersActionsUi != null, openAdd: setAddingType, addFlyout };
}
