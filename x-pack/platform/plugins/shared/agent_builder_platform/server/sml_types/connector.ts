/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isSavedObjectErrorResult } from '@kbn/core/server';
import type { KibanaRequest } from '@kbn/core-http-server';
import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import type { Logger } from '@kbn/logging';
import type { SmlTypeDefinition } from '@kbn/agent-builder-sml-plugin/server';
import {
  SmlSearchFilterType,
  getSmlOriginId,
  kibanaPermissions,
} from '@kbn/agent-builder-sml-plugin/server';
import type { ConnectorAttachmentData } from '@kbn/agent-builder-common/attachments';
import { AttachmentType } from '@kbn/agent-builder-common/attachments';
import {
  formatConnectorActionLine,
  getConnectorAuthType,
  isActionSupportedForAuthType,
  isSpecificActionsSelection,
  type SelectedActions,
} from '@kbn/connector-specs';
import {
  createConnectorSpecProvider,
  filterSpecActionsBySelection,
} from '@kbn/agent-builder-server';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import { CONNECTOR_KI_TYPE } from '@kbn/agent-builder-elastic-ai-index-ki-types';
import { isChatCallableConnectorType } from '../skills/connector_authoring/utils';

interface ConnectorSmlTypeDeps {
  /**
   * Returns a saved objects client scoped to the given request that can read
   * hidden `action` saved objects. Uses `includedHiddenTypes: ['action']` so
   * the client respects the user's security context while still accessing the
   * hidden type.
   */
  getActionSavedObjectsClient: (request: KibanaRequest) => Promise<SavedObjectsClientContract>;
  getActionsStart: () => Promise<ActionsPluginStart>;
  logger: Logger;
}

/**
 * Creates the SML type definition for connectors.
 *
 * Connectors are indexed into the SML via event-driven calls and during periodic crawls.
 */
export const createConnectorSmlType = (deps: ConnectorSmlTypeDeps): SmlTypeDefinition => {
  const { getActionSavedObjectsClient, getActionsStart, logger } = deps;
  // The crawl hooks (`list`, `getSmlEntry`) run without a request, so specs are read from the
  // actions start contract instead of an ActionsClient.
  const getSpecProvider = async () =>
    createConnectorSpecProvider({ actionsStart: await getActionsStart() });

  return {
    id: CONNECTOR_KI_TYPE,
    attachmentType: AttachmentType.connector,

    async *list(context) {
      const specProvider = await getSpecProvider();
      const finder = context.savedObjectsClient.createPointInTimeFinder({
        type: 'action',
        perPage: 1000,
        namespaces: ['*'],
      });
      try {
        for await (const response of finder.find()) {
          yield response.saved_objects
            .filter((so) => {
              const { actionTypeId } = so.attributes as { actionTypeId?: string };
              return isChatCallableConnectorType(actionTypeId ?? '', specProvider);
            })
            .map((so) => ({
              id: so.id,
              updatedAt: so.updated_at ?? new Date().toISOString(),
              spaces: so.namespaces ?? [],
            }));
        }
      } finally {
        await finder.close();
      }
    },

    getSmlEntry: async (originId, context) => {
      try {
        const specProvider = await getSpecProvider();
        const so = await context.savedObjectsClient.get('action', originId);
        const attrs = so.attributes as {
          name?: string;
          actionTypeId?: string;
          config?: Record<string, unknown>;
        };
        const name = attrs.name ?? originId;
        const actionTypeId = attrs.actionTypeId ?? '';
        const selectedActions = attrs.config?.selectedActions as SelectedActions;

        const spec = specProvider.getSpec(actionTypeId);
        const displayName = spec?.displayName ?? actionTypeId;
        const description = spec?.description ?? '';

        const authType = getConnectorAuthType({ config: attrs.config });
        const isRestricted =
          isSpecificActionsSelection(selectedActions) ||
          (authType !== undefined &&
            spec?.actions.some(
              (action) => action.isTool && !isActionSupportedForAuthType(action, authType)
            ));
        const visibleActions = spec
          ? filterSpecActionsBySelection(spec.actions, selectedActions, {
              authType,
              requireDescription: true,
            })
          : [];
        const subActionDescriptions = visibleActions.map((action) =>
          formatConnectorActionLine(action.name, action)
        );

        const headerParts = [...new Set([name, displayName, description].filter(Boolean))];
        const contentParts = [
          ...headerParts,
          ...(isRestricted ? ['Only these actions are callable:'] : []),
          ...subActionDescriptions,
        ];

        return {
          type: CONNECTOR_KI_TYPE,
          title: name,
          content: contentParts.join('\n'),
        };
      } catch (error) {
        context.logger.warn(
          `SML connector: failed to get data for '${originId}': ${(error as Error).message}`
        );
        return undefined;
      }
    },

    requiredHiddenTypes: ['action'],

    searchByTitle: async ({ title, size, constraints }, { request }) => {
      const specProvider = await getSpecProvider();
      const allowedIds = constraints?.[SmlSearchFilterType.connector]?.ids;
      if (allowedIds?.length === 0) {
        return [];
      }
      const soClient = await getActionSavedObjectsClient(request);
      const fields = ['name', 'actionTypeId'];
      // The agent's connectors are known, so read just those instead of listing every connector.
      const { saved_objects: connectors } = allowedIds
        ? await soClient.bulkGet<{ name?: string; actionTypeId?: string }>(
            allowedIds.map((id) => ({ type: 'action', id, fields }))
          )
        : await soClient.find<{ name?: string; actionTypeId?: string }>({
            type: 'action',
            fields,
            perPage: 1000,
          });
      const lowerTitle = title.toLowerCase();

      return connectors
        .flatMap((connector) => (isSavedObjectErrorResult(connector) ? [] : [connector]))
        .filter(
          ({ id, attributes: { name = id, actionTypeId = '' } }) =>
            isChatCallableConnectorType(actionTypeId, specProvider) &&
            name.toLowerCase().includes(lowerTitle)
        )
        .slice(0, size)
        .map(({ id, attributes }) => ({ originId: id, title: attributes.name ?? id }));
    },

    getPermissions: () => kibanaPermissions({ kiType: CONNECTOR_KI_TYPE }),

    toAttachment: async (item, context) => {
      const originId = getSmlOriginId(item);
      try {
        const soClient = await getActionSavedObjectsClient(context.request);
        const so = await soClient.get('action', originId);
        const attrs = so.attributes as {
          name?: string;
          actionTypeId?: string;
          config?: Record<string, unknown>;
        };
        const connectorName = attrs.name ?? originId;
        const connectorType = attrs.actionTypeId ?? '';
        const attachmentSelectedActions = attrs.config?.selectedActions as SelectedActions;
        const authType = getConnectorAuthType({ config: attrs.config });

        const data: ConnectorAttachmentData = {
          connector_id: originId,
          connector_name: connectorName,
          connector_type: connectorType,
          ...(isSpecificActionsSelection(attachmentSelectedActions)
            ? { selected_actions: attachmentSelectedActions }
            : {}),
          ...(authType !== undefined ? { auth_type: authType } : {}),
        };

        return {
          type: AttachmentType.connector,
          data,
          origin: originId,
        };
      } catch (error) {
        logger.warn(
          `SML connector: failed to convert '${originId}' to attachment: ${
            (error as Error).message
          }`
        );
        return undefined;
      }
    },
  };
};
