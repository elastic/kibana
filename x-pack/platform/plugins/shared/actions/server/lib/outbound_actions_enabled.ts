/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import {
  OUTBOUND_ENABLED_CONFIG_KEY,
  connectorTypeIsDual,
  getAuthFieldsPersistedInConfigFromSpec,
} from '@kbn/connector-specs';
import { i18n } from '@kbn/i18n';
import type { ConnectorSpec } from '@kbn/connector-specs';
import type { ActionType } from '../types';
import { generateConfigSchema } from './single_file_connectors/generate_config_schema';

export const OUTBOUND_ACTIONS_DISABLED_MESSAGE = i18n.translate(
  'xpack.actions.serverSideErrors.outboundActionsDisabled',
  {
    defaultMessage:
      'Outbound actions are turned off for this connector. Turn them on to run or test actions.',
  }
);

/**
 * Rejects `is_outbound_actions_enabled` on types that are not dual.
 */
export const assertOutboundActionsToggleAllowed = ({
  actionTypeId,
  requestedEnabled,
}: {
  actionTypeId: string;
  requestedEnabled: boolean | undefined;
}): void => {
  if (requestedEnabled === undefined) {
    return;
  }
  if (connectorTypeIsDual(actionTypeId)) {
    return;
  }
  throw Boom.badRequest(
    i18n.translate('xpack.actions.serverSideErrors.outboundActionsToggleNotDual', {
      defaultMessage:
        'Outbound actions can only be turned off for connectors that both send and receive.',
    })
  );
};

/**
 * Create: omit = on. Only dual types can be off.
 */
export const resolveCreateOutboundActionsEnabled = ({
  actionTypeId,
  requestedEnabled,
}: {
  actionTypeId: string;
  requestedEnabled: boolean | undefined;
}): boolean => {
  if (!connectorTypeIsDual(actionTypeId)) {
    return true;
  }
  return requestedEnabled !== false;
};

/**
 * Update: omit = keep previous. Only dual types can be off.
 */
export const resolveUpdateOutboundActionsEnabled = ({
  actionTypeId,
  requestedEnabled,
  previouslyEnabled,
}: {
  actionTypeId: string;
  requestedEnabled: boolean | undefined;
  previouslyEnabled: boolean;
}): boolean => {
  if (!connectorTypeIsDual(actionTypeId)) {
    return true;
  }
  return requestedEnabled === undefined ? previouslyEnabled : requestedEnabled;
};

/**
 * A dual connector needs at least one direction on.
 */
export const assertInboundOrOutboundEnabled = ({
  actionTypeId,
  isInboundEventsEnabled,
  isOutboundActionsEnabled,
}: {
  actionTypeId: string;
  isInboundEventsEnabled: boolean;
  isOutboundActionsEnabled: boolean;
}): void => {
  if (!connectorTypeIsDual(actionTypeId)) {
    return;
  }
  if (isInboundEventsEnabled || isOutboundActionsEnabled) {
    return;
  }
  throw Boom.badRequest(
    i18n.translate('xpack.actions.serverSideErrors.inboundAndOutboundDisabled', {
      defaultMessage:
        'A connector that both sends and receives needs at least one of inbound events or outbound actions turned on.',
    })
  );
};

/** The saved outbound state of a connector, or `undefined` when the type is not dual. */
export const readOutboundActionsEnabled = ({
  actionTypeId,
  config,
}: {
  actionTypeId: string;
  config?: object | null;
}): boolean | undefined => {
  if (!connectorTypeIsDual(actionTypeId)) {
    return undefined;
  }
  if (config === undefined || config === null) {
    return true;
  }
  return !(OUTBOUND_ENABLED_CONFIG_KEY in config && config[OUTBOUND_ENABLED_CONFIG_KEY] === false);
};

/**
 * Removes any client value of the reserved key, then writes `false` when outbound is off.
 * On leaves no key, so existing connectors stay unchanged. Off also stores an empty list of
 * selected actions, which every reader already treats as no actions.
 */
export const applyOutboundEnabledToConfig = (
  config: Record<string, unknown>,
  isOutboundActionsEnabled: boolean
): Record<string, unknown> => {
  const { [OUTBOUND_ENABLED_CONFIG_KEY]: _omit, ...rest } = config;
  return isOutboundActionsEnabled
    ? rest
    : { ...rest, [OUTBOUND_ENABLED_CONFIG_KEY]: false, selectedActions: [] };
};

/**
 * Turning outbound back on starts with no selection, which means all actions. The empty list
 * stored while outbound was off is dropped, because an empty list is only valid while it is off.
 */
export const dropEmptySelectedActions = (
  config: Record<string, unknown>
): Record<string, unknown> => {
  const { selectedActions, ...rest } = config;
  return Array.isArray(selectedActions) && selectedActions.length === 0 ? rest : config;
};

/**
 * Sets the top-level outbound state on dual connectors, read from their config. The config of a
 * preconfigured or system connector can be hidden in the result, so it is read from the raw
 * in-memory connector with the same id instead.
 */
export const attachOutboundActionsEnabled = <
  T extends {
    id: string;
    actionTypeId: string;
    isPreconfigured?: boolean;
    isSystemAction?: boolean;
    config?: object;
  },
>(
  connectors: T[],
  inMemoryConfigById: ReadonlyMap<string, object | undefined>
): Array<T & { isOutboundActionsEnabled?: boolean }> =>
  connectors.map((connector) => {
    const isInMemory = connector.isPreconfigured === true || connector.isSystemAction === true;
    const isEnabled = readOutboundActionsEnabled({
      actionTypeId: connector.actionTypeId,
      config: isInMemory ? inMemoryConfigById.get(connector.id) : connector.config,
    });
    return isEnabled === undefined
      ? connector
      : { ...connector, isOutboundActionsEnabled: isEnabled };
  });

/** True when the request sent no secrets at all. An empty object counts as omitted. */
export const areSecretsOmitted = (secrets: Record<string, unknown> | undefined): boolean =>
  secrets === undefined || Object.keys(secrets).length === 0;

/**
 * The same action type with a config validator where every spec field is optional.
 * Used when outbound is off. Sent fields keep their validation.
 */
export const getOutboundDisabledValidationType = ({
  actionType,
  spec,
}: {
  actionType: ActionType;
  spec: ConnectorSpec | undefined;
}): ActionType => {
  if (spec === undefined) {
    return actionType;
  }
  return {
    ...actionType,
    validate: {
      ...actionType.validate,
      config: generateConfigSchema(spec.schema, Object.keys(spec.actions ?? {}), {
        allFieldsOptional: true,
        allowEmptySelectedActions: true,
        authFieldsPersistedInConfig: getAuthFieldsPersistedInConfigFromSpec(spec.auth),
      }),
    },
  };
};
