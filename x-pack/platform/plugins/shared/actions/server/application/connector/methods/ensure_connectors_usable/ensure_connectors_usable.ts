/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { isSavedObjectErrorResult } from '@kbn/core/server';

import type { ActionsClientContext } from '../../../../actions_client';
import { ACTION_SAVED_OBJECT_TYPE } from '../../../../constants/saved_objects';
import { createConnectorAclReader } from '../../../../lib/connector_acl_reader';
import { authorizeConnectorsExecute, getConnectorOls } from '../../../../lib/connector_access';
import { getActionKibanaPrivileges } from '../../../../lib/get_action_kibana_privileges';
import type { RawAction } from '../../../../types';

export interface EnsureConnectorsUsableParams {
  context: ActionsClientContext;
  ids: string[];
}

/** Data of the error thrown for a connector the request's credential cannot use. */
export interface UnusableConnectorErrorData {
  connectorId: string;
}

const unusableConnectorError = (connectorId: string) =>
  Boom.forbidden<UnusableConnectorErrorData>(`Unable to use connector "${connectorId}"`, {
    connectorId,
  });

/**
 * Throws unless the request's credential can run every given stored connector. In-memory
 * connectors are skipped.
 */
export const ensureConnectorsUsable = async ({
  context,
  ids,
}: EnsureConnectorsUsableParams): Promise<void> => {
  const storedIds = ids.filter(
    (id) => !context.inMemoryConnectors.some((connector) => connector.id === id)
  );
  if (storedIds.length === 0 || !getConnectorOls(context)) {
    return;
  }

  // The Saved Objects repository checks `view` as the credential, so a connector that it cannot
  // see comes back as an error item.
  const { saved_objects: connectors } =
    await context.unsecuredSavedObjectsClient.bulkGet<RawAction>(
      storedIds.map((id) => ({ type: ACTION_SAVED_OBJECT_TYPE, id }))
    );
  const connectorIdsByType = new Map<string, string[]>();
  for (const connector of connectors) {
    if (isSavedObjectErrorResult(connector)) {
      const { statusCode } = connector.error;
      if (statusCode === 404 || statusCode === 403) {
        throw unusableConnectorError(connector.id);
      }
      throw connector.error;
    }

    const { id, attributes } = connector;
    connectorIdsByType.set(attributes.actionTypeId, [
      ...(connectorIdsByType.get(attributes.actionTypeId) ?? []),
      id,
    ]);
  }

  for (const [actionTypeId, [connectorId]] of connectorIdsByType) {
    try {
      await context.authorization.ensureAuthorized({
        operation: 'execute',
        actionTypeId,
        additionalPrivileges: getActionKibanaPrivileges(context, actionTypeId),
      });
    } catch (error) {
      if (Boom.isBoom(error) && error.output.statusCode === 403) {
        throw unusableConnectorError(connectorId);
      }
      throw error;
    }
  }

  const decisions = await authorizeConnectorsExecute(
    {
      ...context,
      readConnectorAcls: createConnectorAclReader({
        esClient: context.scopedClusterClient.asInternalUser,
      }),
    },
    { ids: storedIds }
  );
  const deniedConnectorId = storedIds.find((id) => decisions.get(id)?.status !== 'allowed');
  if (deniedConnectorId) {
    throw unusableConnectorError(deniedConnectorId);
  }
};
