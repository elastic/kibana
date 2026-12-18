/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-oblt/ui';
import { OTEL_TRACES_INDEX } from '../../../../common/otel_data';
import {
  MOBILE_NETWORK_APPS,
  MOBILE_NETWORK_EXPECTED,
  SUMMARIES_TIME_RANGE,
} from '../../common/fixtures/mobile_data';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';
import { test, testData } from '../fixtures';

/** Both Kibana privileges and the OTel traces, but not the mobile summaries. */
const OTEL_TRACES_ONLY_ROLE = {
  ...testData.DIGITAL_EXPERIENCE_READ_ROLE,
  elasticsearch: { cluster: [], indices: [{ names: [OTEL_TRACES_INDEX], privileges: ['read'] }] },
};

test.describe(
  'Digital Experience mobile Network tab for a traces reader',
  { tag: DIGITAL_EXPERIENCE_TAGS },
  () => {
    test.beforeAll(async ({ apiServices }) => {
      await apiServices.core.settings(FLAG_ON_OVERRIDE);
    });

    test.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginWithCustomRole(OTEL_TRACES_ONLY_ROLE);
    });

    test.afterAll(async ({ apiServices }) => {
      await apiServices.core.settings(FLAG_RESET_OVERRIDE);
    });

    test('shows the requests without the summaries warnings, as it reads the traces alone', async ({
      page,
      pageObjects: { digitalExperience },
    }) => {
      // The requests the global setup writes, an hour back.
      await digitalExperience.gotoApplication(MOBILE_NETWORK_APPS.ui, {
        ...SUMMARIES_TIME_RANGE,
        source: 'otel',
        applicationType: 'mobile',
      });
      await digitalExperience.mobileNetworkTab.click();

      await expect(
        digitalExperience.mobileNetworkEndpoints
          .getByRole('row')
          .filter({ hasText: MOBILE_NETWORK_EXPECTED.orders.endpoint })
      ).toHaveCount(1);
      // The summaries the user can't read are the Overview's: the requests are complete.
      await expect(digitalExperience.mobileNetworkPartialAccess).toBeHidden();
      await expect(page.getByTestId('digitalExperienceMobileSummariesNotSetUp')).toBeHidden();
    });
  }
);
