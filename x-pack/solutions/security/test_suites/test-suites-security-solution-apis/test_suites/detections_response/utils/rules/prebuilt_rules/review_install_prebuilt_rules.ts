/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  api_detection_engine_prebuilt_rules_urls_REVIEW_RULE_INSTALLATION_URL as REVIEW_RULE_INSTALLATION_URL,
  type external_review_rule_installation_review_rule_installation_route_gen_ReviewRuleInstallationRequestBody as ReviewRuleInstallationRequestBody,
  type external_review_rule_installation_review_rule_installation_route_gen_ReviewRuleInstallationResponseBody as ReviewRuleInstallationResponseBody,
} from '@kbn/security-solution-detection-common';

import type SuperTest from 'supertest';

/**
 * Returns prebuilt rules that are available to install
 *
 * @param supertest SuperTest instance
 * @returns Review Install prebuilt rules response
 */
export const reviewPrebuiltRulesToInstall = async (
  supertest: SuperTest.Agent,
  body?: Partial<ReviewRuleInstallationRequestBody>,
  expectedStatusCode: number = 200
): Promise<ReviewRuleInstallationResponseBody> => {
  const response = await supertest
    .post(REVIEW_RULE_INSTALLATION_URL)
    .set('kbn-xsrf', 'true')
    .set('elastic-api-version', '1')
    .set('x-elastic-internal-origin', 'securitySolution')
    .send(body)
    .expect(expectedStatusCode);

  return response.body;
};
