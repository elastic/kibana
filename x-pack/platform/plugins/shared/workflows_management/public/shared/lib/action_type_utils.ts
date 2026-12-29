/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConnectorTypeInfo } from '@kbn/workflows';

export function getActionTypeIdFromStepType(stepType: string): string {
  const cleanStepType = stepType.startsWith('.') ? stepType.slice(1) : stepType;
  const [actionType] = cleanStepType.split('.');
  return `.${actionType}`;
}

export function getActionTypeDisplayNameFromStepType(stepType: string): string {
  const actionType = getActionTypeIdFromStepType(stepType).slice(1); // Remove the leading dot
  return actionType.charAt(0).toUpperCase() + actionType.slice(1);
}

/** Returns the step's action when the auth type of the selected connector does not support it. */
export function getUnavailableConnectorAction(
  connectorTypes: Record<string, ConnectorTypeInfo>,
  connectorId: string,
  stepType: string
): { connectorName: string; subAction: string } | undefined {
  const connectorType = connectorTypes[getActionTypeIdFromStepType(stepType)];
  const connector = connectorType?.instances.find(({ id }) => id === connectorId);
  const subAction = stepType.replace(/^\./, '').split('.').slice(1).join('.');

  if (
    !connector?.supportedSubActions ||
    connector.supportedSubActions.includes(subAction) ||
    !connectorType.subActions.some(({ name }) => name === subAction)
  ) {
    return undefined;
  }
  return { connectorName: connector.name, subAction };
}

/**
 * Returns if the selected Slack (v2) connector needs a `channel` to send a message, or does not accept one.
 * An incoming webhook has a fixed channel. It is the only Slack auth type that can't list channels.
 */
export function getSlackChannelRequirement(
  connectorTypes: Record<string, ConnectorTypeInfo>,
  connectorId: string,
  stepType: string
): { connectorName: string; needsChannel: boolean } | undefined {
  if (stepType !== 'slack2.sendMessage') {
    return undefined;
  }
  const connector = connectorTypes['.slack2']?.instances.find(({ id }) => id === connectorId);
  return connector?.supportedSubActions
    ? {
        connectorName: connector.name,
        needsChannel: connector.supportedSubActions.includes('listChannels'),
      }
    : undefined;
}
