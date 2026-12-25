/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { AclChangeError } from '@kbn/ols';
import {
  OUTBOUND_ENABLED_CONFIG_KEY,
  connectorTypeHasInboundEvents,
  connectorTypeIsDual,
  connectorTypePublishesKeys,
} from '@kbn/connector-specs';
import { i18n } from '@kbn/i18n';
import { omit } from 'lodash';
import { SavedObjectsUtils, SavedObjectsErrorHelpers } from '@kbn/core/server';
import { ACTION_TYPE_SOURCES } from '@kbn/actions-types';
import {
  createConnectorSigningKey,
  getSigningKeyPublicBaseUrl,
} from '../../../../lib/connector_signing_keys';
import { resolveInboundEventsSpaceId } from '../../../../inbound/resolve_inbound_events_space_id';
import type { Connector } from '../../types';
import type { ConnectorCreateParams } from './types';
import { ConnectorAuditAction, connectorAuditEvent } from '../../../../lib/audit_events';
import { validateConfig, validateConnector, validateSecrets } from '../../../../lib';
import { isConnectorDeprecated } from '../../lib';
import type { HookServices, RawAction } from '../../../../types';
import { tryCatch } from '../../../../lib';
import { invokePostCreateListeners } from '../../../../lib/invoke_lifecycle_listeners';
import {
  getConnectorAuthType,
  getConnectorCreateErrorType,
  recordConnectorCreate,
  toBoundedLabel,
} from '../../../../lib/connector_metrics';
import { ensureConfigAuthType } from '../../../../lib/ensure_config_auth_type';
import { ensureNotKibanaManagedAuthType } from '../../../../lib/ensure_not_kibana_managed_auth_type';
import { inferAuthMode } from '../../../../lib/infer_auth_mode';
import { resolveConnectorSpecVersion } from '../../../../lib/resolve_connector_spec_version';
import { getConnectorSpaceId } from '../../../../lib/connector_access';
import { ACTION_SAVED_OBJECT_TYPE } from '../../../../constants/saved_objects';
import { validateConnectorId } from '../../../../../common/validate_connector_id';
import {
  invalidateStoredConnectorEventIdentity,
  mintInboundEventIdentityAttributes,
  toRawActionIdentityAttributes,
} from '../../../../inbound/event_identity';
import {
  assertInboundEventsToggleAllowed,
  resolveCreateInboundEventsEnabled,
} from '../../../../inbound/inbound_events_enabled';
import {
  applyOutboundEnabledToConfig,
  assertInboundOrOutboundEnabled,
  areSecretsOmitted,
  assertOutboundActionsToggleAllowed,
  getOutboundDisabledValidationType,
  resolveCreateOutboundActionsEnabled,
} from '../../../../lib/outbound_actions_enabled';

export async function create(params: ConnectorCreateParams): Promise<Connector> {
  const { actionTypeId, config, secrets } = params.action;
  const authType = getConnectorAuthType({ config, secrets });

  try {
    const connector = await createConnector(params);
    recordConnectorCreate({
      connectorType: actionTypeId,
      authType,
      specBased: params.context.actionTypeRegistry.isSpecActionType(actionTypeId),
    });
    return connector;
  } catch (error) {
    // A failed request can carry values that were never validated, so unregistered ones are not used as labels.
    const { actionTypeRegistry, authTypeRegistry } = params.context;
    recordConnectorCreate({
      connectorType: toBoundedLabel(actionTypeId, actionTypeRegistry.has(actionTypeId)),
      authType: toBoundedLabel(authType, authType === 'none' || authTypeRegistry.has(authType)),
      specBased: actionTypeRegistry.isSpecActionType(actionTypeId),
      errorType: getConnectorCreateErrorType(error),
    });
    throw error;
  }
}

async function createConnector({
  context,
  action: {
    actionTypeId,
    name,
    config: requestConfig,
    secrets,
    specVersion,
    isInboundEventsEnabled: requestedInboundEventsEnabled,
    isOutboundActionsEnabled: requestedOutboundActionsEnabled,
    acl,
  },
  options,
}: ConnectorCreateParams): Promise<Connector> {
  // The reserved key is set from the top-level switch only. A client value is ignored.
  const config = omit(requestConfig, OUTBOUND_ENABLED_CONFIG_KEY);
  const id = options?.id || SavedObjectsUtils.generateId();

  try {
    await context.authorization.ensureAuthorized({
      operation: 'create',
      actionTypeId,
    });
  } catch (error) {
    context.auditLogger?.log(
      connectorAuditEvent({
        action: ConnectorAuditAction.CREATE,
        savedObject: { type: 'action', id },
        error,
      })
    );
    throw error;
  }

  const foundInMemoryConnector = context.inMemoryConnectors.find(
    (connector) => connector.id === id
  );

  if (
    context.actionTypeRegistry.isSystemActionType(actionTypeId) ||
    foundInMemoryConnector?.isSystemAction
  ) {
    throw Boom.badRequest(
      i18n.translate('xpack.actions.serverSideErrors.systemActionCreationForbidden', {
        defaultMessage: 'System action creation is forbidden. Action type: {actionTypeId}.',
        values: {
          actionTypeId,
        },
      })
    );
  }

  if (foundInMemoryConnector?.isPreconfigured) {
    throw Boom.badRequest(
      i18n.translate('xpack.actions.serverSideErrors.predefinedIdConnectorAlreadyExists', {
        defaultMessage: 'This {id} already exists in a preconfigured action.',
        values: {
          id,
        },
      })
    );
  }

  ensureNotKibanaManagedAuthType({ actionTypeId, secrets, config });
  assertInboundEventsToggleAllowed({
    actionTypeId,
    requestedEnabled: requestedInboundEventsEnabled,
  });
  assertOutboundActionsToggleAllowed({
    actionTypeId,
    requestedEnabled: requestedOutboundActionsEnabled,
  });
  const isInboundEventsEnabled = resolveCreateInboundEventsEnabled({
    actionTypeId,
    requestedEnabled: requestedInboundEventsEnabled,
  });
  const isOutboundActionsEnabled = resolveCreateOutboundActionsEnabled({
    actionTypeId,
    requestedEnabled: requestedOutboundActionsEnabled,
  });
  assertInboundOrOutboundEnabled({
    actionTypeId,
    isInboundEventsEnabled,
    isOutboundActionsEnabled,
  });

  const configurationUtilities = context.actionTypeRegistry.getUtils();
  const { resolvedSpecVersion, actionTypeForValidation } = resolveConnectorSpecVersion({
    actionType: context.actionTypeRegistry.get(actionTypeId),
    specVersion,
    configurationUtilities,
  });
  // With outbound off, spec config fields are optional and secrets can be omitted.
  const actionType = isOutboundActionsEnabled
    ? actionTypeForValidation
    : getOutboundDisabledValidationType({
        actionType: actionTypeForValidation,
        spec: context.actionTypeRegistry.getSpec(actionTypeId, resolvedSpecVersion),
      });

  const validatedActionTypeConfig = validateConfig(actionType, config, {
    configurationUtilities,
  });
  const validatedActionTypeSecrets =
    !isOutboundActionsEnabled && areSecretsOmitted(secrets)
      ? {}
      : validateSecrets(actionType, secrets, {
          configurationUtilities,
        });
  if (actionType.validate?.connector) {
    validateConnector(actionType, { config, secrets });
  }
  context.actionTypeRegistry.ensureActionTypeEnabled(actionTypeId);

  const publishesKeys = connectorTypePublishesKeys(actionTypeId);
  if (publishesKeys) {
    getSigningKeyPublicBaseUrl(context.publicBaseUrl);
  }

  if (options?.id) {
    validateConnectorId(options.id);
  }

  // Requested access is validated before any side effect, such as the pre-save hook, so that an invalid
  // request leaves nothing behind. The repository builds the stored ACL in the same write that creates
  // the connector: it is never created public and restricted later.
  if (acl) {
    const ols = context.securityService?.authz.ols;
    if (!ols) {
      throw Boom.badRequest('Object-level security (OLS) is disabled.');
    }
    try {
      await ols.asScoped(context.request).validateInitialAcl({
        type: ACTION_SAVED_OBJECT_TYPE,
        spaceId: getConnectorSpaceId(context),
        requested: acl,
      });
    } catch (error) {
      // A refused request is the caller's error. Anything else stays a server error.
      throw error instanceof AclChangeError ? Boom.badRequest(error.message) : error;
    }
  }

  const hookServices: HookServices = {
    scopedClusterClient: context.scopedClusterClient,
  };

  if (actionType.preSaveHook) {
    try {
      await actionType.preSaveHook({
        connectorId: id,
        config,
        secrets,
        logger: context.logger,
        request: context.request,
        services: hookServices,
        isUpdate: false,
      });
    } catch (error) {
      context.auditLogger?.log(
        connectorAuditEvent({
          action: ConnectorAuditAction.CREATE,
          savedObject: { type: 'action', id },
          error,
        })
      );
      throw error;
    }
  }

  context.auditLogger?.log(
    connectorAuditEvent({
      action: ConnectorAuditAction.CREATE,
      savedObject: { type: 'action', id },
      outcome: 'unknown',
    })
  );
  const authMode = inferAuthMode({
    authTypeRegistry: context.authTypeRegistry,
    secrets,
    config,
  });

  const configWithAuthType =
    actionType.source === ACTION_TYPE_SOURCES.spec
      ? ensureConfigAuthType(
          validatedActionTypeConfig as Record<string, unknown>,
          validatedActionTypeSecrets as Record<string, unknown>
        )
      : validatedActionTypeConfig;
  const configForSave = connectorTypeIsDual(actionTypeId)
    ? applyOutboundEnabledToConfig(configWithAuthType, isOutboundActionsEnabled)
    : configWithAuthType;
  const identityAttributes = isInboundEventsEnabled
    ? await mintInboundEventIdentityAttributes(context, {
        connectorId: id,
        actionTypeId,
      })
    : undefined;

  const result = await tryCatch(
    async () =>
      await context.unsecuredSavedObjectsClient.create<RawAction>(
        'action',
        {
          actionTypeId,
          name,
          isMissingSecrets: false,
          config: configForSave,
          secrets: validatedActionTypeSecrets,
          ...(authMode !== undefined ? { authMode } : {}),
          ...(identityAttributes ? toRawActionIdentityAttributes(identityAttributes) : {}),
          hasInboundEventIdentity: Boolean(identityAttributes),
          ...(resolvedSpecVersion !== undefined ? { specVersion: resolvedSpecVersion } : {}),
        },
        { id, ...(acl ? { initialAcl: acl } : {}) }
      )
  );

  if (result instanceof Error) {
    await invalidateStoredConnectorEventIdentity(context, id, identityAttributes);
  }

  // The key is written only after this request owns the connector ID, so a conflicting create
  // cannot overwrite the key of an existing connector.
  if (publishesKeys && !(result instanceof Error)) {
    try {
      await createConnectorSigningKey({
        unsecuredSavedObjectsClient: context.unsecuredSavedObjectsClient,
        publicBaseUrl: context.publicBaseUrl,
        spaceId: resolveInboundEventsSpaceId(context),
        connectorTypeId: actionTypeId,
        connectorId: id,
      });
    } catch (error) {
      await context.unsecuredSavedObjectsClient.delete('action', id);
      throw error;
    }
  }

  const wasSuccessful = !(result instanceof Error);
  const label = `connectorId: "${id}"; type: ${actionTypeId}`;
  const tags = ['post-save-hook', id];

  if (actionType.postSaveHook) {
    try {
      await actionType.postSaveHook({
        connectorId: id,
        config,
        secrets,
        logger: context.logger,
        request: context.request,
        services: hookServices,
        isUpdate: false,
        wasSuccessful,
      });
    } catch (err) {
      context.logger.error(`postSaveHook create error for ${label}: ${err.message}`, {
        tags,
      });
    }
  }

  // Invoke cross-plugin lifecycle listeners (fire-and-forget to avoid blocking the API response)
  void invokePostCreateListeners(
    context.connectorLifecycleListeners,
    actionTypeId,
    {
      connectorId: id,
      connectorName: name,
      config,
      logger: context.logger,
      request: context.request,
      services: hookServices,
      wasSuccessful,
    },
    context.logger
  );

  if (!wasSuccessful) {
    if (SavedObjectsErrorHelpers.isConflictError(result)) {
      throw Boom.conflict(
        i18n.translate('xpack.actions.serverSideErrors.connectorIdConflict', {
          defaultMessage: 'A connector is already using this ID: {id}. Choose a different ID.',
          values: { id },
        })
      );
    }
    throw result;
  }

  return {
    id: result.id,
    actionTypeId: result.attributes.actionTypeId,
    isMissingSecrets: result.attributes.isMissingSecrets,
    name: result.attributes.name,
    config: result.attributes.config,
    isPreconfigured: false,
    isSystemAction: false,
    isDeprecated: isConnectorDeprecated(result.attributes),
    isConnectorTypeDeprecated: context.actionTypeRegistry.isDeprecated(actionTypeId),
    ...(result.attributes.specVersion !== undefined
      ? { specVersion: result.attributes.specVersion }
      : {}),
    ...(result.attributes.authMode !== undefined ? { authMode: result.attributes.authMode } : {}),
    ...(connectorTypeHasInboundEvents(actionTypeId) ? { isInboundEventsEnabled } : {}),
    ...(connectorTypeIsDual(actionTypeId) ? { isOutboundActionsEnabled } : {}),
  };
}
