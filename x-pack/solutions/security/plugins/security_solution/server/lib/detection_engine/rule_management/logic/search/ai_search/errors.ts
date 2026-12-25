/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IKibanaResponse, KibanaResponseFactory } from '@kbn/core/server';
import { transformError } from '@kbn/securitysolution-es-utils';
import type {
  RuleAiSearchErrorReason,
  RuleAiSearchErrorResponse,
} from '../../../../../../../common/api/detection_engine/rule_management';
import { buildSiemResponse } from '../../../../routes/utils';

const STATUS_CODES: Record<RuleAiSearchErrorReason, 400 | 409 | 503> = {
  too_many_filtered_rules: 400,
  sync_in_progress: 409,
  unavailable: 503,
};

export class RuleAiSearchError extends Error {
  public readonly statusCode: 400 | 409 | 503;

  constructor(
    public readonly reason: RuleAiSearchErrorReason,
    message: string
  ) {
    super(message);
    this.statusCode = STATUS_CODES[reason];
  }
}

export const buildRuleAiSearchErrorResponse = (
  response: KibanaResponseFactory,
  error: unknown
): IKibanaResponse => {
  if (!(error instanceof RuleAiSearchError)) {
    const { statusCode, message } = transformError(error as Error);
    return buildSiemResponse(response).error({ statusCode, body: message });
  }
  const body: RuleAiSearchErrorResponse = {
    message: error.message,
    status_code: error.statusCode,
    reason: error.reason,
  };
  return response.custom({
    statusCode: error.statusCode,
    headers: { 'content-type': 'application/json' },
    body: Buffer.from(JSON.stringify(body)),
  });
};
