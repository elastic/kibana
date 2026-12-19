/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TELEMETRY_SDK_LANGUAGE } from '@kbn/apm-types';
import { escapeStringValue } from '@kbn/esql-utils';
import { esqlEnvironmentCondition } from './esql_values';
import { BROWSER_SDK_LANGUAGE, ENVIRONMENT_FIELDS } from './otel_data';
import { SOURCE_SERVICE_NAME_FIELD } from './otel_source_fields';

export interface ApplicationQueryParams {
  serviceName: string;
  /** All environments when unset. */
  environment?: string;
}

/** The `WHERE` conditions that keep the documents of one EDOT Browser application and environment. */
export const applicationConditions = ({
  serviceName,
  environment,
}: ApplicationQueryParams): string[] =>
  [
    `${TELEMETRY_SDK_LANGUAGE} == ${escapeStringValue(BROWSER_SDK_LANGUAGE)}`,
    `${SOURCE_SERVICE_NAME_FIELD} == ${escapeStringValue(serviceName)}`,
    esqlEnvironmentCondition(environment, ENVIRONMENT_FIELDS),
  ].filter((condition): condition is string => condition !== undefined);
