/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  api_detection_engine_model_rule_schema_RuleSignatureId as RuleSignatureId,
  api_detection_engine_model_rule_schema_RuleVersion as RuleVersion,
} from '@kbn/security-solution-detection-common';

export interface RuleVersionSpecifier {
  rule_id: RuleSignatureId;
  version: RuleVersion;
}
