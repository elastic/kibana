/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Type } from '@kbn/config-schema';
import { SchemaTypeError } from '@kbn/config-schema';
import type { RouteValidationFunction } from '@kbn/core/server';

import type { CloudConnectorCallbackReport } from '../../../common/types/models/provisioning_callback';
import { reportIacProvisionerCallbackReportJudged } from '../../services/telemetry/iac_provisioner_telemetry';

/**
 * The receive route's body validation, as the router would run the schema itself, except that
 * a body of no provider's shape is counted as a report judged invalid before it is refused. The
 * router refuses such a body without calling the handler, so without this a stack sending broken
 * reports would look like one that never reported. The schema stays on the function, where the
 * OpenAPI generator looks for the schema behind a validation function.
 */
export const withReportShapeTelemetry = (
  reportSchema: Type<CloudConnectorCallbackReport>
): RouteValidationFunction<CloudConnectorCallbackReport> & { _sourceSchema: unknown } => {
  const validate: RouteValidationFunction<CloudConnectorCallbackReport> = (
    value,
    { ok, badRequest }
  ) => {
    try {
      return ok(reportSchema.validate(value));
    } catch (error) {
      reportIacProvisionerCallbackReportJudged({
        provider: 'unknown',
        outcome: 'invalid',
        rejectionReason: 'report_shape',
      });
      // The schema's own error, with its path, so the 400 reads as it did from the router.
      const cause = error instanceof Error ? error.cause : undefined;
      return cause instanceof SchemaTypeError
        ? badRequest(cause.message, cause.path)
        : badRequest(error);
    }
  };
  return Object.assign(validate, { _sourceSchema: reportSchema });
};
