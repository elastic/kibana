/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { ActionTypeRegistry } from '../../../action_type_registry';
import { SpecVersionUnavailableError } from '../../../lib/errors';
import type { ActionType } from '../../../types';
import { getConnectorSandboxHosts } from './get_connector_sandbox_hosts';

/** Whether instances of a connector type can hand credentials to a sandbox  */
export const isSandboxCapableConnectorType = (
  actionType: Pick<
    ActionType,
    'isSystemActionType' | 'sandboxSupportedAuthTypes' | 'isSandboxCapable'
  >
): boolean =>
  !actionType.isSystemActionType &&
  (typeof actionType.isSandboxCapable === 'function' ||
    (actionType.sandboxSupportedAuthTypes?.length ?? 0) > 0);

interface SandboxCapableConnectorOptions {
  actionTypeId: string;
  /** Pre-resolved action type (e.g. for a connector's pinned spec version). */
  actionType?: ActionType;
  /** Connector's pinned spec version, used when `actionType` is not provided. */
  specVersion?: string;
  /** Used to name the connector in the log when its sandbox hosts cannot be resolved. */
  connectorId?: string;
  logger?: Logger;
  config?: Record<string, unknown>;
  /** Persisted connector lists omit secrets; credential resolution supplies validated secrets. */
  secrets?: Record<string, unknown>;
  actionTypeRegistry: Pick<ActionTypeRegistry, 'has' | 'get'>;
}

const resolveSandboxActionType = ({
  actionType,
  actionTypeId,
  specVersion,
  actionTypeRegistry,
}: SandboxCapableConnectorOptions): ActionType | undefined => {
  if (actionType) {
    return actionType;
  }
  if (!actionTypeRegistry.has(actionTypeId)) {
    return undefined;
  }
  try {
    return actionTypeRegistry.get(actionTypeId, specVersion, { requireMajorOne: true });
  } catch (err) {
    if (err instanceof SpecVersionUnavailableError) {
      return undefined;
    }
    throw err;
  }
};

/**
 * True when the connector's auth supports sandbox credential injection: either the action type
 * opts in via isSandboxCapable, or config.authType is in sandboxSupportedAuthTypes (spec auth
 * opt-in). Does not check sandbox hosts; see isSandboxCapableConnector.
 */
export const hasSandboxCapableAuth = (options: SandboxCapableConnectorOptions): boolean => {
  const { config, secrets } = options;
  const actionType = resolveSandboxActionType(options);
  if (!actionType || actionType.isSystemActionType) {
    return false;
  }

  // Stored secrets are not decrypted at list time, so the predicate works from config alone
  // unless the caller already holds the secrets in memory.
  if (actionType.isSandboxCapable?.({ config: config ?? {}, secrets: secrets ?? {} })) {
    return true;
  }

  const sandboxSupportedAuthTypes = actionType.sandboxSupportedAuthTypes ?? [];
  const authType = secrets?.authType ?? config?.authType;
  return (
    typeof authType === 'string' &&
    authType.length > 0 &&
    sandboxSupportedAuthTypes.includes(authType)
  );
};

/**
 * True when the connector can use sandbox credential injection: its auth supports it and it
 * resolves to at least one sandbox host the credential proxy accepts. A connector with no valid
 * hosts is left out of sandbox connector lists, so it cannot break sandbox use for others.
 */
export const isSandboxCapableConnector = (options: SandboxCapableConnectorOptions): boolean => {
  const actionType = resolveSandboxActionType(options);
  if (!actionType) {
    return false;
  }

  return (
    hasSandboxCapableAuth({ ...options, actionType }) &&
    getConnectorSandboxHosts({
      actionType,
      config: options.config,
      connectorId: options.connectorId,
      logger: options.logger,
    }).length > 0
  );
};
