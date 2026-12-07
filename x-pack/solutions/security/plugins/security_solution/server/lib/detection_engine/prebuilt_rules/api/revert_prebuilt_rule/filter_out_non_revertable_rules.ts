/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  api_detection_engine_model_rule_schema_utils_isCustomizedPrebuiltRule as isCustomizedPrebuiltRule,
  isNonCustomizedPrebuiltRule,
  BulkRevertSkipReasonEnum,
  type BulkActionReversionSkipResult,
  type RuleResponse,
} from '@kbn/security-solution-detection-common';

export const filterOutNonRevertableRules = (rules: RuleResponse[]) => {
  const skipped: BulkActionReversionSkipResult[] = [];
  const rulesToRevert = rules.filter((rule) => {
    if (isCustomizedPrebuiltRule(rule)) {
      return true;
    }

    if (isNonCustomizedPrebuiltRule(rule)) {
      skipped.push({
        id: rule.id,
        skip_reason: BulkRevertSkipReasonEnum.RULE_NOT_CUSTOMIZED,
      });
      return false;
    }

    skipped.push({
      id: rule.id,
      skip_reason: BulkRevertSkipReasonEnum.RULE_NOT_PREBUILT,
    });
    return false;
  });

  return { rulesToRevert, skipped };
};
