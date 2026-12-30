/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type ExternalSourceValidationContext = 'create' | 'update' | 'upsert';

export const getExternalSourceNotFoundMessage = (id: string): string =>
  `External source with ID "${id}" not found`;

export const getExternalSourceAlreadyExistsMessage = (id: string): string =>
  `External source with ID "${id}" already exists`;

export const getExternalSourceImmutableFieldsChangedMessage = (fields: readonly string[]): string =>
  `Some fields cannot be changed after creation: ${fields.join(', ')}.`;

export const getExternalSourceVersionConflictMessage = (id: string): string =>
  `External source with ID "${id}" has already been updated by another user`;

export const getExternalSourceTypeUnavailableMessage = ({
  type,
  connectorTypeId,
}: {
  type: string;
  connectorTypeId: string;
}): string =>
  `External source type "${type}" is not available on this cluster. Connectors must be able to receive events (xpack.actions.inboundEvents.enabled), and the "${connectorTypeId}" connector type must be enabled in xpack.actions.enabledActionTypes and allowed by the current license.`;

export const getInvalidExternalSourceDataMessage = (
  context: ExternalSourceValidationContext,
  zodError: string
): string => `Error validating ${context} external source data - ${zodError}`;
