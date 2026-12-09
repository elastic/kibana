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
import {
  RULE_AI_SEARCH_MAX_FILTERED_RULES,
  RULE_AI_SEARCH_TIMEOUT_MS,
} from '../../../../../../../common/detection_engine/rule_management/ai_search';
import { buildSiemResponse } from '../../../../routes/utils';

const MAX_FILTERED_RULES = RULE_AI_SEARCH_MAX_FILTERED_RULES.toLocaleString('en-US');
const TIMEOUT_SECONDS = RULE_AI_SEARCH_TIMEOUT_MS / 1000;

/** 503 means try again later. 400 means a setting or the request must change. */
const ERRORS: Record<RuleAiSearchErrorReason, { statusCode: 400 | 503; message: string }> = {
  feature_flag_off: {
    statusCode: 400,
    message: 'AI search for installed rules is not available.',
  },
  license: {
    statusCode: 400,
    message: 'AI search for installed rules needs an Enterprise license.',
  },
  ai_features_off: { statusCode: 400, message: 'AI features are off in this space.' },
  service_accounts_off: {
    statusCode: 400,
    message: 'Service accounts are off in this deployment.',
  },
  models_missing: {
    statusCode: 400,
    message: 'The models of AI search for installed rules are not available.',
  },
  not_enabled: { statusCode: 400, message: 'AI search for installed rules is off in this space.' },
  too_many_filtered_rules: {
    statusCode: 400,
    message: `The filter keeps more than ${MAX_FILTERED_RULES} rules. Make the filter narrower.`,
  },
  first_sync_running: {
    statusCode: 503,
    message: 'The first sync of AI search in this space has not finished yet.',
  },
  index_failed: {
    statusCode: 503,
    message: `The AI search index request failed or took more than ${TIMEOUT_SECONDS} seconds.`,
  },
  rerank_failed: {
    statusCode: 503,
    message: `The AI search reranker failed or took more than ${TIMEOUT_SECONDS} seconds.`,
  },
};

export class RuleAiSearchError extends Error {
  public readonly statusCode: 400 | 503;

  constructor(public readonly reason: RuleAiSearchErrorReason) {
    super(ERRORS[reason].message);
    this.statusCode = ERRORS[reason].statusCode;
  }
}

/** A `RuleAiSearchError` keeps its status code and gets its reason in the body. */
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
