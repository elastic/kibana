/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { i18n } from '@kbn/i18n';
import type { ActionConnector } from '@kbn/alerts-ui-shared';
import { fetchConnector } from '@kbn/alerts-ui-shared/src/common/apis/fetch_connector';
import type { SandboxConnector } from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../../hooks/use_kibana';
import { useRefreshSandboxConnectors } from '../../../data/sandbox_connectors/use_fetch_sandbox_connectors';
import { useStartSourceScan } from '../../../data/source_scan/use_source_scan';
import {
  credentialsChanged,
  shouldRescanAfterEdit,
} from '../../../data/source_scan/should_rescan_after_edit';
import { scanSourceOf } from './connector_scan';

const UPDATE_CONNECTOR_PATH = '/api/actions/connector/';

/** Preconfigured connectors have no config; they cannot be edited here anyway. */
const configOf = (connector: ActionConnector): Record<string, unknown> | undefined =>
  (connector as { config?: Record<string, unknown> }).config;

export function useEditConnector(): {
  canEdit: boolean;
  openEdit: (connector: Pick<SandboxConnector, 'id' | 'name'>) => Promise<void>;
  editFlyout: React.ReactElement | null;
} {
  const { application, http, notifications, triggersActionsUi, nightshiftInvestigations } =
    useKibana().services;
  const refresh = useRefreshSandboxConnectors();
  const { startScan } = useStartSourceScan();
  const client = nightshiftInvestigations?.investigationsClient;
  // The update response never carries secrets, so the save request is watched for them.
  const submittedSecrets = useRef<unknown>(undefined);
  const [editing, setEditing] = useState<ActionConnector | undefined>();
  const canEdit = Boolean(triggersActionsUi) && application.capabilities.actions?.save === true;

  useEffect(() => {
    if (!editing) return;
    submittedSecrets.current = undefined;
    return http.intercept?.({
      request: (options) => {
        if (
          options.method?.toUpperCase() === 'PUT' &&
          options.path.includes(`${UPDATE_CONNECTOR_PATH}${editing.id}`)
        ) {
          try {
            submittedSecrets.current = JSON.parse(String(options.body)).secrets;
          } catch {
            submittedSecrets.current = undefined;
          }
        }
      },
    });
  }, [http, editing]);

  /**
   * Fixing a key should not leave a failed source stuck: when the saved credentials changed and
   * the connector's latest scan got nowhere (or there is none), scan it once.
   */
  const rescanAfterEdit = useCallback(
    async (before: ActionConnector, updated: ActionConnector) => {
      const source = scanSourceOf({
        id: before.id,
        name: before.name,
        connector_type_id: before.actionTypeId,
        is_preconfigured: false,
      });
      const secrets = submittedSecrets.current;
      submittedSecrets.current = undefined;
      if (!source || !client) return;
      const changedCredentials = credentialsChanged({
        submittedSecrets: secrets,
        before: configOf(before),
        after: configOf(updated),
      });
      if (!changedCredentials) return;
      try {
        const { status } = await client.fetch('GET /internal/nightshift/sources/{source}/_scan', {
          params: { path: { source } },
          signal: null,
        });
        // The source's latest scan may belong to another connector: this one has none then.
        const latestScan = status?.connector_id === updated.id ? status : null;
        if (shouldRescanAfterEdit({ changedCredentials, latestScan })) {
          startScan(source, updated.id);
        }
      } catch {
        // Without the status there is nothing to decide on; Settings still offers Rescan.
      }
    },
    [client, startScan]
  );

  const openEdit = useCallback(
    async (connector: Pick<SandboxConnector, 'id' | 'name'>) => {
      try {
        setEditing(await fetchConnector(connector.id, { http }));
      } catch (err) {
        notifications.toasts.addError(err as Error, {
          title: i18n.translate('xpack.nightshift.sandboxConnectors.editLoadError', {
            defaultMessage: 'Could not load connector {name}',
            values: { name: connector.name },
          }),
        });
      }
    },
    [http, notifications.toasts]
  );

  const editFlyout = useMemo(() => {
    if (!editing || !triggersActionsUi) return null;
    return triggersActionsUi.getEditConnectorFlyout({
      connector: editing,
      onClose: () => setEditing(undefined),
      onConnectorUpdated: (updated) => {
        refresh();
        setEditing(undefined);
        void rescanAfterEdit(editing, updated);
      },
    });
  }, [editing, refresh, rescanAfterEdit, triggersActionsUi]);

  return { canEdit, openEdit, editFlyout };
}
