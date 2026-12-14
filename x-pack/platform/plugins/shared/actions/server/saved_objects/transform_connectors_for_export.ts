/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObject } from '@kbn/core/server';
import type { ActionsConfigurationUtilities } from '../actions_config';
import { validateSecrets } from '../lib';
import { SpecVersionUnavailableError } from '../lib/errors';
import type { RawAction, ActionType, ActionTypeRegistryContract } from '../types';

export function transformConnectorsForExport(
  connectors: SavedObject[],
  actionTypeRegistry: ActionTypeRegistryContract
): Array<SavedObject<RawAction>> {
  return connectors.map((c) => {
    const connector = c as SavedObject<RawAction>;
    let actionType: ActionType | undefined;
    try {
      actionType = actionTypeRegistry.get(
        connector.attributes.actionTypeId,
        connector.attributes.specVersion
      );
    } catch (err) {
      // A node behind on catalog reload must still export connectors; treat secrets as missing.
      if (!(err instanceof SpecVersionUnavailableError)) {
        throw err;
      }
    }
    return transformConnectorForExport(connector, actionType, actionTypeRegistry.getUtils());
  });
}

function transformConnectorForExport(
  connector: SavedObject<RawAction>,
  actionType: ActionType | undefined,
  configurationUtilities: ActionsConfigurationUtilities
): SavedObject<RawAction> {
  let isMissingSecrets = false;

  if (!actionType) {
    isMissingSecrets = true;
  } else {
    try {
      // If connector requires secrets, this will throw an error
      validateSecrets(actionType, {}, { configurationUtilities });

      // If connector has optional (or no) secrets, set isMissingSecrets value to value of hasAuth
      // If connector doesn't have hasAuth value, default to isMissingSecrets: false
      isMissingSecrets = (connector?.attributes?.config?.hasAuth as boolean) ?? false;
    } catch (err) {
      isMissingSecrets = true;
    }
  }

  const {
    apiKey: _apiKey,
    uiamApiKey: _uiamApiKey,
    uiamApiKeyExternal: _uiamApiKeyExternal,
    hasInboundEventIdentity: _hasInboundEventIdentity,
    ...exportAttributes
  } = connector.attributes;
  // Legacy config.ingestTokenHash is ignored and must not be exported.
  const { ingestTokenHash: _ingestTokenHash, ...exportConfig } = (exportAttributes.config ??
    {}) as Record<string, unknown>;

  return {
    ...connector,
    attributes: {
      ...exportAttributes,
      config: exportConfig,
      secrets: {},
      isMissingSecrets,
      apiKey: null,
      uiamApiKey: null,
      hasInboundEventIdentity: false,
    },
  };
}
