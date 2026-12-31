/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import {
  ENVIRONMENT_ALL_VALUE,
  ENVIRONMENT_NOT_DEFINED_VALUE,
} from '../../../common/environment_filter_values';

/** The environment of a latency map as an ES|QL condition. None for every environment. */
export const environmentEsqlCondition = (environment: string): string | undefined => {
  if (!environment || environment === ENVIRONMENT_ALL_VALUE) {
    return undefined;
  }
  if (environment === ENVIRONMENT_NOT_DEFINED_VALUE) {
    return `(service.environment == ${escapeStringValue(
      ENVIRONMENT_NOT_DEFINED_VALUE
    )} OR service.environment IS NULL)`;
  }
  return `service.environment == ${escapeStringValue(environment)}`;
};
