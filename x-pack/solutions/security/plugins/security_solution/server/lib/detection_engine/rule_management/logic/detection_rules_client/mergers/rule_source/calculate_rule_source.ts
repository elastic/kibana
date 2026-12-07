/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  api_detection_engine_model_rule_schema_RuleResponse as RuleResponse,
  api_detection_engine_model_rule_schema_RuleSource as RuleSource,
} from '@kbn/security-solution-detection-common';
import type { PrebuiltRuleAsset } from '../../../../../prebuilt_rules';
import type { IPrebuiltRuleAssetsClient } from '../../../../../prebuilt_rules/logic/rule_assets/prebuilt_rule_assets_client';
import { calculateExternalRuleSource } from './calculate_external_rule_source';
import { createDefaultInternalRuleSource } from './create_default_internal_rule_source';

interface CalculateRuleSourceProps {
  prebuiltRuleAssetClient: IPrebuiltRuleAssetsClient;
  nextRule: RuleResponse;
  currentRule: RuleResponse | undefined;
  matchingAsset?: PrebuiltRuleAsset | null;
}

export async function calculateRuleSource({
  prebuiltRuleAssetClient,
  nextRule,
  currentRule,
  matchingAsset,
}: CalculateRuleSourceProps): Promise<RuleSource> {
  // This is a prebuilt rule and, despite the name, they are not immutable. So
  // we need to recalculate `ruleSource.isCustomized` based on the rule's contents.
  if (nextRule.immutable) {
    // 3 possible states for `matchingAsset`:
    // valid object = A matching rule asset (used as-is).
    // undefined = caller did not look it up, fetch here.
    // null = already looked and found nothing, skip fetch.
    let baseRule = matchingAsset;
    if (baseRule === undefined) {
      baseRule = (
        await prebuiltRuleAssetClient.fetchAssetsByVersion([
          {
            rule_id: nextRule.rule_id,
            version: nextRule.version,
          },
        ])
      ).assets.at(0);
    }

    return calculateExternalRuleSource({
      baseRule: baseRule ?? undefined,
      nextRule,
      currentRule,
    });
  }

  return createDefaultInternalRuleSource();
}
