/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { isConnectorOutboundActionsEnabled } from '@kbn/connector-specs';
import type { AuthMode } from '@kbn/connector-specs';
import type { SavedObject } from '@kbn/core/server';
import type { RawAction, ActionType } from '../../../types';
import { getActionKibanaPrivileges } from '../../../lib/get_action_kibana_privileges';
import { ensureConnectorOperation } from '../../../lib/connector_access';
import { isPreconfigured } from '../../../lib/is_preconfigured';
import { isSystemAction } from '../../../lib/is_system_action';
import { ACTION_SAVED_OBJECT_TYPE } from '../../../constants/saved_objects';
import type { ActionsClientContext } from '../../../actions_client';
import { validateSecrets } from '../../../lib';
import { SpecVersionUnavailableError } from '../../../lib/errors';
import { OUTBOUND_ACTIONS_DISABLED_MESSAGE } from '../../../lib/outbound_actions_enabled';

export interface ResolvedConnectorAuth {
  connectorId: string;
  actionTypeId: string;
  actionType: ActionType;
  authMode?: AuthMode;
  config: Record<string, unknown>;
  validatedSecrets: Record<string, unknown>;
  profileUid?: string;
}

/** Authorizes execute access and loads decrypted, validated connector credentials in the current space. */
export async function getConnectorAuth(
  context: ActionsClientContext,
  connectorId: string,
  {
    onActionType,
  }: {
    onActionType?: (actionType: ActionType, actionTypeId: string) => void;
  } = {}
): Promise<ResolvedConnectorAuth> {
  const {
    actionTypeRegistry,
    authorization,
    encryptedSavedObjectsClient,
    inMemoryConnectors,
    isESOCanEncrypt,
    logger: log,
    request,
    spaces,
    unsecuredSavedObjectsClient,
    getCurrentUserProfileId,
  } = context;

  let storedConnector: SavedObject<RawAction> | undefined;
  let actionTypeId: string | undefined;
  let authMode: AuthMode | undefined;
  let specVersion: string | undefined;
  let config: Record<string, unknown> = {};

  try {
    if (isPreconfigured(context, connectorId) || isSystemAction(context, connectorId)) {
      const connector = inMemoryConnectors.find(
        (inMemoryConnector) => inMemoryConnector.id === connectorId
      );

      actionTypeId = connector?.actionTypeId;
      authMode = connector?.authMode;
      config = (connector?.config ?? {}) as Record<string, unknown>;
    } else {
      storedConnector = await unsecuredSavedObjectsClient.get<RawAction>(
        ACTION_SAVED_OBJECT_TYPE,
        connectorId
      );
      const { attributes } = storedConnector;

      actionTypeId = attributes.actionTypeId;
      authMode = attributes.authMode;
      specVersion = attributes.specVersion;
      config = attributes.config ?? {};
    }
  } catch (err) {
    log.debug(`Failed to retrieve actionTypeId for action [${connectorId}]`, err);
    throw err;
  }

  let actionType: ActionType;
  try {
    actionType = actionTypeRegistry.get(actionTypeId!, specVersion, { requireMajorOne: true });
  } catch (err) {
    if (err instanceof SpecVersionUnavailableError) {
      throw err.reason === 'not_loaded'
        ? Boom.serverUnavailable(err.message)
        : Boom.badRequest(err.message);
    }
    throw err;
  }
  onActionType?.(actionType, actionTypeId!);

  await authorization.ensureAuthorized({
    operation: 'execute',
    additionalPrivileges: getActionKibanaPrivileges(context, actionTypeId),
    actionTypeId,
  });

  // Running a connector is not decided by the Saved Objects repository, so decide it here, before
  // any secret is decrypted. In-memory connectors have no stored ACL.
  if (storedConnector) {
    await ensureConnectorOperation(context, { connector: storedConnector, operation: 'execute' });
  }

  // A connector with outbound off gives out no credentials, even when secrets are stored.
  if (!isConnectorOutboundActionsEnabled({ actionTypeId: actionTypeId!, config })) {
    throw Boom.badRequest(OUTBOUND_ACTIONS_DISABLED_MESSAGE);
  }

  const inMemoryAction = inMemoryConnectors.find(
    (inMemoryConnector) => inMemoryConnector.id === connectorId
  );

  let secrets;
  let actionTypeIdOfSecrets = actionTypeId;

  if (inMemoryAction) {
    secrets = inMemoryAction.secrets;
    config = (inMemoryAction.config ?? config) as Record<string, unknown>;
  } else {
    if (!isESOCanEncrypt) {
      throw new Error(
        `Unable to retrieve connector secrets because the Encrypted Saved Objects plugin is missing encryption key. Please set xpack.encryptedSavedObjects.encryptionKey in the kibana.yml or use the bin/kibana-encryption-keys command.`
      );
    }

    const spaceId = context.spaceId ?? (spaces && spaces.getSpaceId(request));
    const rawAction = await encryptedSavedObjectsClient.getDecryptedAsInternalUser<RawAction>(
      ACTION_SAVED_OBJECT_TYPE,
      connectorId,
      spaceId && spaceId !== 'default' ? { namespace: spaceId } : {}
    );

    // The type of the copy whose secrets are used, which can differ if the connector changed
    // between the two reads.
    actionTypeIdOfSecrets = rawAction.attributes.actionTypeId;
    secrets = rawAction.attributes.secrets;
    config = rawAction.attributes.config ?? config;
  }

  // The connector was read twice. Check the copy whose secrets are used too, in case outbound
  // was turned off between the reads.
  if (!isConnectorOutboundActionsEnabled({ actionTypeId: actionTypeIdOfSecrets!, config })) {
    throw Boom.badRequest(OUTBOUND_ACTIONS_DISABLED_MESSAGE);
  }

  const configurationUtilities = actionTypeRegistry.getUtils();
  const validatedSecrets = validateSecrets(actionType, secrets, { configurationUtilities });

  const profileUid = await getCurrentUserProfileId?.(request);

  return {
    connectorId,
    actionTypeId: actionTypeId!,
    actionType,
    authMode,
    config,
    validatedSecrets,
    profileUid,
  };
}
