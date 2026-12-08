/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IUiSettingsClient } from '@kbn/core/server';
import type { ILicense } from '@kbn/licensing-types';
import {
  GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR,
  GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY,
} from '@kbn/management-settings-ids';
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import type { RuleAiSearchGateReason } from '../../../../../../../common/api/detection_engine/rule_management';

export type RuleAiSearchGateResult =
  | { open: true }
  | { open: false; reason: RuleAiSearchGateReason };

/** The values that "Use AI features: off" writes, depending on which settings page wrote them. */
const AI_OFF_CONNECTORS = new Set(['NO_DEFAULT_MODEL', 'NO_DEFAULT_CONNECTOR']);

/** "Use AI features" of the space (Stack Management, GenAI settings). */
const areAiFeaturesOn = async (uiSettings: IUiSettingsClient): Promise<boolean> => {
  const [connector, defaultOnly] = await Promise.all([
    uiSettings.get<string>(GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR),
    uiSettings.get<boolean>(GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY),
  ]);
  return !(defaultOnly === true && AI_OFF_CONNECTORS.has(connector));
};

export interface RuleAiSearchGateDeps {
  isFeatureFlagEnabled: boolean;
  getLicense: () => Promise<ILicense | undefined>;
  isProductFeatureEnabled: (key: ProductFeatureSecurityKey) => boolean;
  uiSettings: IUiSettingsClient;
  areServiceAccountsEnabled: () => boolean;
  areModelsAvailable: () => Promise<boolean>;
}

/**
 * The one check whether AI search for installed rules can run in a space. Rule settings, the
 * search route, the agent tool and the sync step use it. Returns the first reason when it cannot.
 */
export const checkRuleAiSearchGate = async ({
  isFeatureFlagEnabled,
  getLicense,
  isProductFeatureEnabled,
  uiSettings,
  areServiceAccountsEnabled,
  areModelsAvailable,
}: RuleAiSearchGateDeps): Promise<RuleAiSearchGateResult> => {
  if (!isFeatureFlagEnabled) {
    return { open: false, reason: 'feature_flag_off' };
  }
  // Enterprise on stateful. On Serverless the license is always Enterprise, and the product
  // feature is on only in the Security Complete tier.
  const license = await getLicense();
  if (
    !license?.hasAtLeast('enterprise') ||
    !isProductFeatureEnabled(ProductFeatureSecurityKey.installedRulesAiSearch)
  ) {
    return { open: false, reason: 'license' };
  }
  if (!(await areAiFeaturesOn(uiSettings))) {
    return { open: false, reason: 'ai_features_off' };
  }
  if (!areServiceAccountsEnabled()) {
    return { open: false, reason: 'service_accounts_off' };
  }
  if (!(await areModelsAvailable())) {
    return { open: false, reason: 'models_missing' };
  }
  return { open: true };
};
