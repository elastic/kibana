/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { connectorTypeIsDual } from '@kbn/connector-specs';

/** Dual create/update send the flag only when the cluster switch is on. Otherwise the key is unknown and the route returns 400. */
export const isOutboundActionsEnabledPayload = (
  actionTypeId: string,
  isOutboundActionsEnabled: boolean | undefined,
  isClusterInboundEventsEnabled: boolean
): { isOutboundActionsEnabled?: boolean } => {
  if (isClusterInboundEventsEnabled && connectorTypeIsDual(actionTypeId)) {
    return { isOutboundActionsEnabled: isOutboundActionsEnabled !== false };
  }
  return {};
};

/**
 * Config and secrets to send on save.
 * With outbound off the spec fields are not part of the form. Edit sends the saved config so
 * `selectedActions`, `authType` and spec fields survive the off period, and no secrets.
 */
export const getOutboundSubmitValues = ({
  isOutboundActionsEnabled,
  formConfig,
  formSecrets,
  savedConfig,
}: {
  isOutboundActionsEnabled: boolean | undefined;
  formConfig: Record<string, unknown> | undefined;
  formSecrets: Record<string, unknown> | undefined;
  savedConfig?: Record<string, unknown>;
}): { config: Record<string, unknown>; secrets: Record<string, unknown> } => {
  if (isOutboundActionsEnabled === false) {
    return { config: savedConfig ?? {}, secrets: {} };
  }
  return { config: formConfig ?? {}, secrets: formSecrets ?? {} };
};

export const noDirectionOnMessage = i18n.translate(
  'xpack.triggersActionsUI.sections.actionConnectorForm.noDirectionOnMessage',
  {
    defaultMessage:
      'Turn on Receive events or Run actions to save this connector. A connector needs at least one direction on.',
  }
);

/**
 * True when a dual connector would be saved with both directions off. The API refuses to enter
 * that state, but accepts saving a connector that already was off in both directions.
 */
export const isSavingWithNoDirectionOn = ({
  actionTypeId,
  isInboundEventsEnabled,
  isOutboundActionsEnabled,
  isClusterInboundEventsEnabled,
  wasOffInBothDirections,
}: {
  actionTypeId: string;
  isInboundEventsEnabled: boolean | undefined;
  isOutboundActionsEnabled: boolean | undefined;
  isClusterInboundEventsEnabled: boolean;
  wasOffInBothDirections: boolean;
}): boolean =>
  isClusterInboundEventsEnabled &&
  connectorTypeIsDual(actionTypeId) &&
  isInboundEventsEnabled !== true &&
  isOutboundActionsEnabled === false &&
  !wasOffInBothDirections;
