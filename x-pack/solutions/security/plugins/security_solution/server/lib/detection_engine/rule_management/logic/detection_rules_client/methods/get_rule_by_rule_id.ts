/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RulesClient } from '@kbn/alerting-plugin/server';

import type {
  api_detection_engine_model_rule_schema_RuleResponse as RuleResponse,
  api_detection_engine_model_rule_schema_RuleSignatureId as RuleSignatureId,
} from '@kbn/security-solution-detection-common';
import { findRules } from '../../search/find_rules';
import { convertAlertingRuleToRuleResponse } from '../converters/convert_alerting_rule_to_rule_response';

interface GetRuleByRuleIdOptions {
  rulesClient: RulesClient;
  ruleId: RuleSignatureId;
}

export const getRuleByRuleId = async ({
  rulesClient,
  ruleId,
}: GetRuleByRuleIdOptions): Promise<RuleResponse | null> => {
  const findRuleResponse = await findRules({
    rulesClient,
    filter: `alert.attributes.params.ruleId: "${ruleId}"`,
    page: 1,
    fields: undefined,
    perPage: undefined,
    sortField: undefined,
    sortOrder: undefined,
  });
  if (findRuleResponse.data.length === 0) {
    return null;
  }
  return convertAlertingRuleToRuleResponse(findRuleResponse.data[0]);
};
