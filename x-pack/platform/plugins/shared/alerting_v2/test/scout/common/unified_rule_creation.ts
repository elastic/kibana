/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';
import { UNIFIED_RULE_CREATION_FEATURE_FLAG } from '../../../common/feature_flags';
import type { AlertingApiServicesFixture } from './alerting_api_services';
import { buildCreateRuleData } from './builders';
import type { AlertingPageObjects } from './ui/fixtures/page_objects';

/** Turns the unified rule creation feature flag on or off for the running Kibana. */
export const setUnifiedRuleCreationFlag = (
  apiServices: Pick<AlertingApiServicesFixture, 'core'>,
  enabled: boolean
): Promise<void> =>
  apiServices.core.settings({
    'feature_flags.overrides': { [UNIFIED_RULE_CREATION_FEATURE_FLAG]: enabled },
  });

/**
 * Creates the rule the rules list needs to render the header "Create rule" button: with no rules
 * the empty state shows the create options inline instead of in the flyout. Returns its id.
 */
export const seedRuleForCreateRuleSearch = async (
  apiServices: Pick<AlertingApiServicesFixture, 'alertingV2'>,
  name: string
): Promise<string> => {
  const rule = await apiServices.alertingV2.rules.create(
    buildCreateRuleData({ enabled: false, metadata: { name } })
  );
  return rule.id;
};

/** Enables unified rule creation and opens the rules list as admin, ready to open the create flyout. */
export const openRulesListWithUnifiedRuleCreation = async ({
  apiServices,
  browserAuth,
  pageObjects,
}: {
  apiServices: Pick<AlertingApiServicesFixture, 'core'>;
  browserAuth: { loginAsAdmin: () => Promise<void> };
  pageObjects: Pick<AlertingPageObjects, 'rulesList'>;
}): Promise<void> => {
  await setUnifiedRuleCreationFlag(apiServices, true);
  await browserAuth.loginAsAdmin();
  await pageObjects.rulesList.goto();
  await expect(pageObjects.rulesList.createRuleButton).toBeVisible();
};
