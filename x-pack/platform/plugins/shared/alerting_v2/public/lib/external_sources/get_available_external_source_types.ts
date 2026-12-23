/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EXTERNAL_SOURCE_TYPES,
  type ExternalSourceType,
  type ListExternalSourceTypesResponse,
} from '@kbn/alerting-v2-schemas';

/** Available types for create, or every client type while availability is unknown. */
export const getAvailableExternalSourceTypes = (
  response: ListExternalSourceTypesResponse | undefined
): readonly ExternalSourceType[] => {
  if (response === undefined) {
    return EXTERNAL_SOURCE_TYPES;
  }

  return response.types.filter((entry) => entry.available).map((entry) => entry.type);
};

/** True when a type is available for create, including while availability is unknown. */
export const hasAvailableExternalSourceType = (
  response: ListExternalSourceTypesResponse | undefined
): boolean => getAvailableExternalSourceTypes(response).length > 0;
