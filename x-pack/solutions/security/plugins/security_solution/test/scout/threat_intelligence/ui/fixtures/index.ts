/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest as baseSpaceTest, createLazyPageObject } from '@kbn/scout-security';
import type { SecurityTestFixtures, SecurityPageObjects, ScoutPage } from '@kbn/scout-security';
import { IndicatorsPage } from './page_objects/indicators_page';

interface ThreatIntelligenceTestFixtures extends SecurityTestFixtures {
  pageObjects: SecurityPageObjects & { indicatorsPage: IndicatorsPage };
}

export const spaceTest = baseSpaceTest.extend<ThreatIntelligenceTestFixtures>({
  pageObjects: async (
    {
      pageObjects,
      page,
    }: {
      pageObjects: ThreatIntelligenceTestFixtures['pageObjects'];
      page: ScoutPage;
    },
    use: (pageObjects: ThreatIntelligenceTestFixtures['pageObjects']) => Promise<void>
  ) => {
    await use({
      ...pageObjects,
      indicatorsPage: createLazyPageObject(IndicatorsPage, page),
    });
  },
});

export { tags } from '@kbn/scout-security';
