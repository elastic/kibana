/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { api_detection_engine_model_rule_schema_RuleResponse as RuleResponse } from '@kbn/security-solution-detection-common';
import type { PrebuiltRuleAsset } from '../rule_assets/prebuilt_rule_asset';

export interface RuleTriad {
  /**
   * The base version of the rule (no customizations)
   */
  base?: PrebuiltRuleAsset;
  /**
   * The currently installed version
   */
  current: RuleResponse;
  /**
   * The latest available version
   */
  target: PrebuiltRuleAsset;
}
