/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { useMemo, useState } from 'react';
import { noop } from 'lodash';
import type { ActionType } from '@kbn/actions-types';
import { useKibana } from '../../../hooks/use_kibana';
import { useRefreshSandboxConnectors } from '../../../data/sandbox_connectors/use_fetch_sandbox_connectors';
import {
  useAgentConnectors,
  type ConnectorRef,
} from '../../../data/sandbox_connectors/use_agent_connectors';
import { ApiKeyHelp, API_KEY_HELP_BUTTON_LABEL } from './api_key_help';
import { getInitialSandboxConnector } from './initial_sandbox_connector';

const EXTERNAL_ELASTICSEARCH_TYPE_ID = '.elasticsearch';

// The investigation agent only needs the connector's credentials, so its actions are hidden, and
// the flyout points to how to create an API key for them.
const getElasticsearchFlyoutProps = (actionType: ActionType) =>
  actionType.id === EXTERNAL_ELASTICSEARCH_TYPE_ID
    ? {
        hiddenSections: ['actions' as const],
        secondaryFlyout: { buttonLabel: API_KEY_HELP_BUTTON_LABEL, content: <ApiKeyHelp /> },
      }
    : {};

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
