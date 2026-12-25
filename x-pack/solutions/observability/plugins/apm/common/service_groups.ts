/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getKqlFieldNamesFromExpression } from '@kbn/es-query';
import { i18n } from '@kbn/i18n';
import {
  AGENT_NAME,
  SERVICE_NAME,
  SERVICE_ENVIRONMENT,
  SERVICE_LANGUAGE_NAME,
} from './es_fields/apm';
export type { ServiceGroup, SavedServiceGroup } from '@kbn/apm-types';

export const LABELS = 'labels'; // implies labels.* wildcard
export const OTEL_RESOURCE_ATTRIBUTES = 'resource.attributes'; // implies resource.attributes.* wildcard

export const APM_SERVICE_GROUP_SAVED_OBJECT_TYPE = 'apm-service-group';
export const MAX_NUMBER_OF_SERVICE_GROUPS = 500;

export const SERVICE_GROUP_SUPPORTED_FIELDS = [
  AGENT_NAME,
  SERVICE_NAME,
  SERVICE_ENVIRONMENT,
  SERVICE_LANGUAGE_NAME,
  LABELS,
  OTEL_RESOURCE_ATTRIBUTES,
];

export function isSupportedField(fieldName: string) {
  return (
    fieldName.startsWith(LABELS) ||
    fieldName.startsWith(`${OTEL_RESOURCE_ATTRIBUTES}.`) ||
    SERVICE_GROUP_SUPPORTED_FIELDS.includes(fieldName)
  );
}

export function validateServiceGroupKuery(kuery: string): {
  isValidFields: boolean;
  isValidSyntax: boolean;
  message?: string;
} {
  try {
    const kueryFields = getKqlFieldNamesFromExpression(kuery);
    const unsupportedKueryFields = kueryFields.filter((fieldName) => !isSupportedField(fieldName));
    if (unsupportedKueryFields.length === 0) {
      return { isValidFields: true, isValidSyntax: true };
    }
    return {
      isValidFields: false,
      isValidSyntax: true,
      message: i18n.translate('xpack.apm.serviceGroups.invalidFields.message', {
        defaultMessage:
          'Query filter for service group does not support fields [{unsupportedFieldNames}]',
        values: {
          unsupportedFieldNames: unsupportedKueryFields.join(', '),
        },
      }),
    };
  } catch (error) {
    return {
      isValidFields: false,
      isValidSyntax: false,
      message: error.message,
    };
  }
}
