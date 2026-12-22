/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConnectorTypeInfo } from '@kbn/workflows';

interface ConnectorActionCapabilities {
  connectorName: string;
  stepTypes: Set<string>;
  supportedStepTypes: Set<string>;
}

export interface ConnectorActionCapabilitiesIndex {
  connectorStepTypes: Set<string>;
  byConnectorId: Map<string, ConnectorActionCapabilities>;
}

export type ConnectorActionClassification =
  | { status: 'notConnectorAction' }
  | { status: 'differentConnectorAction' }
  | { status: 'available' }
  | { status: 'unavailable'; connectorName: string };

export function getActionTypeIdFromStepType(stepType: string): string {
  const cleanStepType = stepType.startsWith('.') ? stepType.slice(1) : stepType;
  const [actionType] = cleanStepType.split('.');
  return `.${actionType}`;
}

export function getActionTypeDisplayNameFromStepType(stepType: string): string {
  const actionType = getActionTypeIdFromStepType(stepType).slice(1); // Remove the leading dot
  return actionType.charAt(0).toUpperCase() + actionType.slice(1);
}

export function buildConnectorActionCapabilitiesIndex(
  connectorTypes: Record<string, ConnectorTypeInfo>
): ConnectorActionCapabilitiesIndex {
  const connectorStepTypes = new Set<string>();
  const byConnectorId = new Map<string, ConnectorActionCapabilities>();

  for (const { actionTypeId, instances, subActions } of Object.values(connectorTypes)) {
    const toStepType = (subAction: string) => `${actionTypeId.replace(/^\./, '')}.${subAction}`;
    const stepTypes = new Set(subActions.map(({ name }) => toStepType(name)));
    stepTypes.forEach((stepType) => connectorStepTypes.add(stepType));

    for (const { id, name, supportedSubActions } of instances) {
      if (supportedSubActions !== undefined) {
        byConnectorId.set(id, {
          connectorName: name,
          stepTypes,
          supportedStepTypes: new Set(supportedSubActions.map(toStepType)),
        });
      }
    }
  }

  return { connectorStepTypes, byConnectorId };
}

export function classifyConnectorAction(
  connectorId: string,
  stepType: string,
  { connectorStepTypes, byConnectorId }: ConnectorActionCapabilitiesIndex
): ConnectorActionClassification | undefined {
  const connector = byConnectorId.get(connectorId);
  if (!connector) {
    return undefined;
  }
  if (!connectorStepTypes.has(stepType)) {
    return { status: 'notConnectorAction' };
  }
  if (!connector.stepTypes.has(stepType)) {
    return { status: 'differentConnectorAction' };
  }
  if (connector.supportedStepTypes.has(stepType)) {
    return { status: 'available' };
  }
  return { status: 'unavailable', connectorName: connector.connectorName };
}
