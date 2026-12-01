/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { OUTBOUND_ENABLED_CONFIG_KEY, connectorTypeIsDual } from '@kbn/connector-specs';
import { i18n } from '@kbn/i18n';

export const OUTBOUND_ACTIONS_DISABLED_MESSAGE = i18n.translate(
  'xpack.actions.serverSideErrors.outboundActionsDisabled',
  {
    defaultMessage:
      'Outbound actions are turned off for this connector. Turn them on to run or test actions.',
  }
);

/**
 * Checks the reserved key of a preconfigured connector (`kibana.yml`).
 * Types that are not dual ignore the key (see `hasIgnoredOutboundKey`), so they are valid here.
 * A `kibana.yml` connector cannot turn inbound events on, so outbound off always leaves both directions off.
 * Returns an error text, or `undefined` when the connector is valid.
 */
export const getPreconfiguredOutboundConfigError = ({
  actionTypeId,
  config,
  isInboundEventsEnabled,
}: {
  actionTypeId: string;
  config: Record<string, unknown>;
  isInboundEventsEnabled: boolean;
}): string | undefined => {
  const value = config[OUTBOUND_ENABLED_CONFIG_KEY];
  if (value === undefined) {
    return undefined;
  }
  if (!connectorTypeIsDual(actionTypeId)) {
    return undefined;
  }
  if (typeof value !== 'boolean') {
    return `config.${OUTBOUND_ENABLED_CONFIG_KEY} must be a boolean.`;
  }
  if (value === false && !isInboundEventsEnabled) {
    return `config.${OUTBOUND_ENABLED_CONFIG_KEY} is false, which leaves both inbound events and outbound actions turned off.`;
  }
  return undefined;
};

/** True when a connector that is not dual sets the reserved key. The key has no effect there. */
export const hasIgnoredOutboundKey = ({
  actionTypeId,
  config,
}: {
  actionTypeId: string;
  config: Record<string, unknown> | undefined;
}): boolean =>
  !connectorTypeIsDual(actionTypeId) && config?.[OUTBOUND_ENABLED_CONFIG_KEY] !== undefined;

/** True when a connector of this type has outbound actions turned off in its raw config. */
export const isOutboundActionsDisabledInConfig = ({
  actionTypeId,
  config,
}: {
  actionTypeId: string;
  config: Record<string, unknown> | undefined;
}): boolean => connectorTypeIsDual(actionTypeId) && config?.[OUTBOUND_ENABLED_CONFIG_KEY] === false;
