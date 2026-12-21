/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RouteValidationResultFactory } from '@kbn/core/server';
import { RouteValidationError } from '@kbn/core-http-server';

import { provisioningCallbackReportSchema } from '../../types/rest_spec/provisioning_callback_providers';
import { reportIacProvisionerCallbackReportJudged } from '../../services/telemetry/iac_provisioner_telemetry';

import { withReportShapeTelemetry } from './report_body_validation';

jest.mock('../../services/telemetry/iac_provisioner_telemetry');

const mockedReportJudged = jest.mocked(reportIacProvisionerCallbackReportJudged);

/** What the router hands a validation function. */
const factory: RouteValidationResultFactory = {
  ok: (value) => ({ value }),
  badRequest: (error, path) => ({ error: new RouteValidationError(error, path) }),
};

const REPORT = {
  role_arn: 'arn:aws:iam::123456789012:role/ElasticWorkloadIdentity-abc',
  stack_arn: 'arn:aws:cloudformation:us-east-1:123456789012:stack/elastic/uuid-1',
};

describe('withReportShapeTelemetry', () => {
  const schema = provisioningCallbackReportSchema();
  const validate = withReportShapeTelemetry(schema);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('passes a report of a known shape through as the schema parses it, counting nothing', () => {
    expect(validate(REPORT, factory)).toEqual({ value: REPORT });
    expect(mockedReportJudged).not.toHaveBeenCalled();
  });

  it("refuses a body that is no provider's shape with the schema's own message", () => {
    const result = validate({ ...REPORT, role_arn: 'not-an-arn' }, factory);

    expect(result.error).toBeInstanceOf(RouteValidationError);
    expect(result.error?.message).toBe('must be an IAM role ARN');
    expect(result.error?.path).toEqual(['role_arn']);
  });

  it('counts a refused body as a report judged invalid by its shape, of no known record', () => {
    validate({}, factory);

    expect(mockedReportJudged).toHaveBeenCalledTimes(1);
    expect(mockedReportJudged).toHaveBeenCalledWith({
      provider: 'unknown',
      outcome: 'invalid',
      rejectionReason: 'report_shape',
    });
  });

  it('carries the schema for the OpenAPI document', () => {
    expect(validate._sourceSchema).toBe(schema);
  });
});
