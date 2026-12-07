/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type PartialThreeWayRuleDiff,
  api_detection_engine_prebuilt_rules_urls_REVIEW_RULE_UPGRADE_URL as REVIEW_RULE_UPGRADE_URL,
  type external_review_rule_upgrade_review_rule_upgrade_route_ReviewRuleUpgradeRequestBody as ReviewRuleUpgradeRequestBody,
  type external_review_rule_upgrade_review_rule_upgrade_route_ReviewRuleUpgradeResponseBody as ReviewRuleUpgradeResponseBody,
} from '@kbn/security-solution-detection-common';

import type SuperTest from 'supertest';

/**
 * Returns prebuilt rules that are available to Upgrade
 *
 * @param supertest SuperTest instance
 * @param body optional request body
 * @param expectedStatusCode defaults to 200
 * @returns Review Upgrade prebuilt rules response
 */
export const reviewPrebuiltRulesToUpgrade = async (
  supertest: SuperTest.Agent,
  body?: Partial<ReviewRuleUpgradeRequestBody>,
  expectedStatusCode: number = 200
): Promise<ReviewRuleUpgradeResponseBody> => {
  const response = await supertest
    .post(REVIEW_RULE_UPGRADE_URL)
    .set('kbn-xsrf', 'true')
    .set('elastic-api-version', '1')
    .set('x-elastic-internal-origin', 'securitySolution')
    .send(body)
    .expect(expectedStatusCode);

  return response.body;
};

export async function fetchFirstPrebuiltRuleUpgradeReviewDiff(
  supertest: SuperTest.Agent
): Promise<PartialThreeWayRuleDiff> {
  const response = await reviewPrebuiltRulesToUpgrade(supertest);

  return response.rules[0].diff;
}
