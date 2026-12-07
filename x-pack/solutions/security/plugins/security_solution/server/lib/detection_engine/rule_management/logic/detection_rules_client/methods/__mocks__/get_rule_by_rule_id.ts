/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type RuleResponse,
  api_detection_engine_model_rule_schema_rule_response_schema_mock_getRulesSchemaMock as getRulesSchemaMock,
} from '@kbn/security-solution-detection-common';

export const getRuleByRuleId = jest
  .fn()
  .mockImplementation(async (): Promise<RuleResponse | null> => getRulesSchemaMock());
