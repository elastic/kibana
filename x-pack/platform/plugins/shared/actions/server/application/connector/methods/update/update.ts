/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { ACTION_TYPE_SOURCES } from '@kbn/actions-types';
import {
  OUTBOUND_ENABLED_CONFIG_KEY,
  connectorTypeHasInboundEvents,
  connectorTypeIsDual,
} from '@kbn/connector-specs';
import { i18n } from '@kbn/i18n';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { isUndefined, omit, omitBy } from 'lodash';
import type { Connector } from '../../types';
import type { ConnectorUpdateParams } from './types';
import { PreconfiguredActionDisabledModificationError } from '../../../../lib/errors/preconfigured_action_disabled_modification';
import { ConnectorAuditAction, connectorAuditEvent } from '../../../../lib/audit_events';
import { validateConfig, validateConnector, validateSecrets } from '../../../../lib';
import { ensureConfigAuthType } from '../../../../lib/ensure_config_auth_type';
import { ensureNotKibanaManagedAuthType } from '../../../../lib/ensure_not_kibana_managed_auth_type';
import { inferAuthMode } from '../../../../lib/infer_auth_mode';
import {
  parseSpecVersion,
  resolveConnectorSpecVersion,
} from '../../../../lib/resolve_connector_spec_version';
import { getAuthMode, isConnectorDeprecated } from '../../lib';
import type { RawAction, HookServices, SavedConnector } from '../../../../types';
import { tryCatch } from '../../../../lib';
import {
  getDecryptedAction,
  hasInboundEventIdentityAttributes,
  invalidateStoredConnectorEventIdentity,
  loadPreviousConnectorEventIdentity,
  mintInboundEventIdentityAttributes,
  toRawActionIdentityAttributes,
} from '../../../../inbound/event_identity';
import { deleteIngressCredentialForConnector } from '../../../../inbound/ingress_credential';
import {
  assertInboundEventsToggleAllowed,
  resolveInboundEventsEnabled,
  resolveUpdateInboundEventsEnabled,
  shouldMintInboundIdentity,
} from '../../../../inbound/inbound_events_enabled';
import {
  applyOutboundEnabledToConfig,
  assertInboundOrOutboundEnabled,
  dropEmptySelectedActions,
  areSecretsOmitted,
  assertOutboundActionsToggleAllowed,
  getOutboundDisabledValidationType,
  readOutboundActionsEnabled,
  resolveUpdateOutboundActionsEnabled,
} from '../../../../lib/outbound_actions_enabled';

const getAuthTypeId = (
  secrets?: Record<string, unknown>,
  config?: Record<string, unknown>
): string | undefined =>
  (secrets as { authType?: string })?.authType ?? (config as { authType?: string })?.authType;

/** Forces `authType` of the saved config, or removes it when the saved config has none. */
const withSavedAuthType = (
  config: Record<string, unknown>,
  savedConfig: Record<string, unknown> | undefined
): Record<string, unknown> => {
  const { authType: _omit, ...rest } = config;
  const savedAuthType = savedConfig?.authType;
  return savedAuthType === undefined ? rest : { ...rest, authType: savedAuthType };
};

export async function update({ context, id, action }: ConnectorUpdateParams): Promise<Connector> {
  try {
    await context.authorization.ensureAuthorized({ operation: 'update' });

    const foundInMemoryConnector = context.inMemoryConnectors.find(
      (connector) => connector.id === id
    );

    if (foundInMemoryConnector?.isSystemAction) {
      throw Boom.badRequest(
        i18n.translate('xpack.actions.serverSideErrors.systemActionUpdateForbidden', {
          defaultMessage: 'System action {id} can not be updated.',
          values: {
            id,
          },
        })
      );
    }

    if (foundInMemoryConnector?.isPreconfigured) {
      throw new PreconfiguredActionDisabledModificationError(
        i18n.translate('xpack.actions.serverSideErrors.predefinedActionUpdateDisabled', {
          defaultMessage: 'Preconfigured action {id} can not be updated.',
          values: {
            id,
          },
        }),
        'update'
      );
    }
  } catch (error) {
    context.auditLogger?.log(
      connectorAuditEvent({
        action: ConnectorAuditAction.UPDATE,
        savedObject: { type: 'action', id },
        error,
      })
    );
    throw error;
  }
  const { attributes, references, version } =
    await context.unsecuredSavedObjectsClient.get<RawAction>('action', id);
  const { actionTypeId, authMode } = attributes;
  const {
    name,
    config: requestConfig,
    secrets,
    specVersion: requestedSpecVersion,
    isInboundEventsEnabled: requestedInboundEventsEnabled,
    isOutboundActionsEnabled: requestedOutboundActionsEnabled,
  } = action;
  // The reserved key is set from the top-level switch only. A client value is ignored.
  const config = omit(requestConfig, OUTBOUND_ENABLED_CONFIG_KEY);

  const currentAuthMode = authMode ?? 'shared';
  const currentAuthTypeId = getAuthTypeId(attributes.secrets, attributes.config);
  const requestedAuthTypeId = getAuthTypeId(secrets, config);

  ensureNotKibanaManagedAuthType({ actionTypeId, secrets, config });
  assertInboundEventsToggleAllowed({
    actionTypeId,
    requestedEnabled: requestedInboundEventsEnabled,
  });
  assertOutboundActionsToggleAllowed({
    actionTypeId,
    requestedEnabled: requestedOutboundActionsEnabled,
  });

  const previouslyInboundEnabled = resolveInboundEventsEnabled({
    actionTypeId,
    hasIdentity: hasInboundEventIdentityAttributes(attributes),
  });
  const isInboundEventsEnabled = resolveUpdateInboundEventsEnabled({
    actionTypeId,
    requestedEnabled: requestedInboundEventsEnabled,
    previouslyEnabled: previouslyInboundEnabled,
  });
  const previouslyOutboundEnabled =
    readOutboundActionsEnabled({
      actionTypeId,
      config: attributes.config,
    }) ?? true;
  const isOutboundActionsEnabled = resolveUpdateOutboundActionsEnabled({
    actionTypeId,
    requestedEnabled: requestedOutboundActionsEnabled,
    previouslyEnabled: previouslyOutboundEnabled,
  });
  // A connector that is already off in both directions, for example after an import, can still
  // be updated. Only saving a connector into that state is rejected.
  const wasOffInBothDirections =
    connectorTypeIsDual(actionTypeId) &&
    previouslyInboundEnabled === false &&
    !previouslyOutboundEnabled;
  if (!wasOffInBothDirections) {
    assertInboundOrOutboundEnabled({
      actionTypeId,
      isInboundEventsEnabled,
      isOutboundActionsEnabled,
    });
  }

  // Outbound off with no secrets sent: the saved auth type is kept, so it is not checked.
  const isOutboundOffWithoutSecrets = !isOutboundActionsEnabled && areSecretsOmitted(secrets);

  const wasOutboundDisabled =
    readOutboundActionsEnabled({
      actionTypeId,
      config: attributes.config,
    }) === false;

  // Turning outbound back on starts with all actions selected. The empty list stored while it
  // was off is dropped before validation, because an empty list is only valid while it is off.
  const configToValidate =
    wasOutboundDisabled && isOutboundActionsEnabled ? dropEmptySelectedActions(config) : config;

  // A connector created with outbound off has not chosen an auth mode yet. An old shared
  // connector with no stored `authMode` is pinned to shared when outbound is turned off
  // (see `shouldPinSharedAuthMode`), so it can never reach this state.
  const isAuthModeNotChosen =
    authMode === undefined && wasOutboundDisabled && currentAuthTypeId === undefined;

  // Turning outbound off on a connector with no stored auth mode saves the resolved mode.
  const shouldPinSharedAuthMode =
    authMode === undefined &&
    connectorTypeIsDual(actionTypeId) &&
    !wasOutboundDisabled &&
    !isOutboundActionsEnabled;

  const requestedAuthMode = isOutboundOffWithoutSecrets
    ? undefined
    : inferAuthMode({
        authTypeRegistry: context.authTypeRegistry,
        secrets,
        config,
      });

  if (!isOutboundOffWithoutSecrets && !isAuthModeNotChosen) {
    if (currentAuthMode === 'per-user') {
      if (requestedAuthTypeId !== currentAuthTypeId) {
        throw Boom.badRequest(
          i18n.translate('xpack.actions.serverSideErrors.perUserConnectorAuthTypeChangeForbidden', {
            defaultMessage:
              'Authentication type cannot be changed for per-user connectors. Connector: {id}.',
            values: { id },
          })
        );
      }
    } else if (requestedAuthMode === 'per-user') {
      throw Boom.badRequest(
        i18n.translate('xpack.actions.serverSideErrors.sharedConnectorPerUserAuthTypeForbidden', {
          defaultMessage:
            'Authentication type cannot be changed to a per-user type for shared connectors. Connector: {id}.',
          values: { id },
        })
      );
    }
  }

  const registeredActionType = context.actionTypeRegistry.get(actionTypeId);
  const configurationUtilities = context.actionTypeRegistry.getUtils();

  const pinnedMajor =
    configurationUtilities.isCatalogEnabled() && registeredActionType.specs
      ? parseSpecVersion(attributes.specVersion ?? '')?.major
      : undefined;
  const { resolvedSpecVersion, actionTypeForValidation } = configurationUtilities.isCatalogEnabled()
    ? resolveConnectorSpecVersion({
        actionType: registeredActionType,
        specVersion: requestedSpecVersion ?? pinnedMajor?.toString(),
        configurationUtilities,
      })
    : { resolvedSpecVersion: undefined, actionTypeForValidation: registeredActionType };
  // With outbound off, spec config fields are optional and secrets can be omitted.
  const actionType = isOutboundActionsEnabled
    ? actionTypeForValidation
    : getOutboundDisabledValidationType({
        actionType: actionTypeForValidation,
        spec: context.actionTypeRegistry.getSpec(
          actionTypeId,
          resolvedSpecVersion ?? attributes.specVersion
        ),
      });

  const validatedActionTypeConfig = validateConfig(actionType, configToValidate, {
    configurationUtilities,
  });
  const validatedActionTypeSecrets = isOutboundOffWithoutSecrets
    ? {}
    : validateSecrets(actionType, secrets, {
        configurationUtilities,
      });
  if (actionType.validate?.connector) {
    validateConnector(actionType, { config: configToValidate, secrets });
  }

  context.actionTypeRegistry.ensureActionTypeEnabled(actionTypeId);

  const hookServices: HookServices = {
    scopedClusterClient: context.scopedClusterClient,
  };

  const getSavedConnector = async (): Promise<SavedConnector | undefined> => {
    try {
      const saved = await getDecryptedAction(context, id);
      return {
        config: saved.config,
        secrets: saved.secrets,
        isMissingSecrets: saved.isMissingSecrets,
      };
    } catch (error) {
      if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
        return undefined;
      }
      throw error;
    }
  };

  // Every failure after the pre-save hook must reach the post-save hook, which undoes its changes.
  const runPostSaveHook = async (wasSuccessful: boolean) => {
    try {
      await actionType.postSaveHook?.({
        connectorId: id,
        config,
        secrets,
        logger: context.logger,
        request: context.request,
        services: hookServices,
        isUpdate: true,
        wasSuccessful,
        previousConfig: attributes.config,
        getSavedConnector,
        isOutboundActionsEnabled,
      });
    } catch (err) {
      context.logger.error(
        `postSaveHook update error for connectorId: "${id}"; type: ${actionTypeId}: ${err.message}`,
        { tags: ['post-save-hook', id] }
      );
    }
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
        isUpdate: true,
        previousConfig: attributes.config,
        getSavedConnector,
        isOutboundActionsEnabled,
      });
    } catch (error) {
      context.auditLogger?.log(
        connectorAuditEvent({
          action: ConnectorAuditAction.UPDATE,
          savedObject: { type: 'action', id },
          error,
        })
      );
      throw error;
    }
  }

  context.auditLogger?.log(
    connectorAuditEvent({
      action: ConnectorAuditAction.UPDATE,
      savedObject: { type: 'action', id },
      outcome: 'unknown',
    })
  );

  const configWithAuthType =
    actionType.source === ACTION_TYPE_SOURCES.spec
      ? isOutboundOffWithoutSecrets
        ? withSavedAuthType(validatedActionTypeConfig, attributes.config)
        : ensureConfigAuthType(
            validatedActionTypeConfig as Record<string, unknown>,
            validatedActionTypeSecrets as Record<string, unknown>
          )
      : validatedActionTypeConfig;
  const configForSave = connectorTypeIsDual(actionTypeId)
    ? applyOutboundEnabledToConfig(configWithAuthType, isOutboundActionsEnabled)
    : configWithAuthType;
  const shouldDisableInbound =
    connectorTypeIsDual(actionTypeId) && requestedInboundEventsEnabled === false;

  let previousIdentity: Awaited<ReturnType<typeof loadPreviousConnectorEventIdentity>>;
  if (connectorTypeHasInboundEvents(actionTypeId)) {
    try {
      previousIdentity = await loadPreviousConnectorEventIdentity(context, id);
    } catch (err) {
      previousIdentity = undefined;
      if (!shouldDisableInbound) {
        await runPostSaveHook(false);
        throw err;
      }
      context.logger.error(
        `Failed to decrypt previous connector event identity for "${id}"; disable will continue and the stored framework key may remain valid: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  } else {
    previousIdentity = undefined;
  }

  const identityAttributes = shouldMintInboundIdentity({ actionTypeId, isInboundEventsEnabled })
    ? await mintInboundEventIdentityAttributes(context, {
        connectorId: id,
        actionTypeId,
      }).catch(async (error) => {
        await runPostSaveHook(false);
        throw error;
      })
    : undefined;

  const attributesWithoutIdentity = omit(attributes, [
    'apiKey',
    'uiamApiKey',
    'uiamApiKeyExternal',
  ]);

  const result = await tryCatch(
    async () =>
      await context.unsecuredSavedObjectsClient.create<RawAction>(
        'action',
        {
          ...attributesWithoutIdentity,
          actionTypeId,
          name,
          isMissingSecrets: false,
          config: configForSave,
          secrets: validatedActionTypeSecrets,
          ...(resolvedSpecVersion !== undefined ? { specVersion: resolvedSpecVersion } : {}),
          ...(isAuthModeNotChosen && requestedAuthMode !== undefined
            ? { authMode: requestedAuthMode }
            : {}),
          ...(shouldPinSharedAuthMode ? { authMode: currentAuthMode } : {}),
          ...(identityAttributes ? toRawActionIdentityAttributes(identityAttributes) : {}),
          hasInboundEventIdentity: Boolean(identityAttributes),
        },
        omitBy(
          {
            id,
            overwrite: true,
            references,
            version,
          },
          isUndefined
        )
      )
  );

  if (result instanceof Error) {
    await invalidateStoredConnectorEventIdentity(context, id, identityAttributes);
  } else {
    try {
      if (shouldDisableInbound) {
        await deleteIngressCredentialForConnector({
          unsecuredSavedObjectsClient: context.unsecuredSavedObjectsClient,
          connectorId: id,
          logger: context.logger,
        });
      }
    } finally {
      await invalidateStoredConnectorEventIdentity(context, id, previousIdentity);
    }
  }

  const wasSuccessful = !(result instanceof Error);
  await runPostSaveHook(wasSuccessful);

  if (!wasSuccessful) {
    throw result;
  }

  await context.evictClientPool?.(id);

  try {
    await context.connectorTokenClient.deleteConnectorTokens({
      connectorId: id,
      authMode,
      skipRevocation: true,
    });
  } catch (e) {
    context.logger.error(
      `Failed to delete auth tokens for connector "${id}" after update: ${e.message}`
    );
  }

  const resolvedAuthMode = getAuthMode(
    result.attributes.authMode as Connector['authMode'] | undefined
  );

  return {
    id,
    actionTypeId: result.attributes.actionTypeId as string,
    isMissingSecrets: result.attributes.isMissingSecrets as boolean,
    name: result.attributes.name as string,
    config: result.attributes.config as Record<string, unknown>,
    isPreconfigured: false,
    isSystemAction: false,
    isDeprecated: isConnectorDeprecated(result.attributes),
    isConnectorTypeDeprecated: context.actionTypeRegistry.isDeprecated(actionTypeId),
    authMode: resolvedAuthMode,
    ...(result.attributes.specVersion !== undefined
      ? { specVersion: result.attributes.specVersion }
      : {}),
    ...(connectorTypeHasInboundEvents(actionTypeId) ? { isInboundEventsEnabled } : {}),
    ...(connectorTypeIsDual(actionTypeId) ? { isOutboundActionsEnabled } : {}),
  };
}
