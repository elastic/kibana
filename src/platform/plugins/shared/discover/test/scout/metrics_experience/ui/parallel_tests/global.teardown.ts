/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { globalTeardownHook } from '@kbn/scout';
import { METRICS_TEST_INDEX_NAME, METRICS_TEST_INDEX_NAME_OTHER } from '../fixtures/constants';

globalTeardownHook(
  'Teardown metrics experience tests data',
  async ({ esClient, apiServices, log }) => {
    log.debug('[teardown:metrics] resetting feature flag overrides');
    await apiServices.core.settings({
      'feature_flags.overrides': {
        'discover.metricsExperienceEditGridSettingsEnabled': null,
        'discover.metricsExperienceSortEnabled': null,
        'observability.metricsHeatmapsEnabled': null,
      },
    });

    log.debug('[teardown:metrics] deleting custom metrics test indices');
    await esClient.indices.delete({ index: METRICS_TEST_INDEX_NAME, ignore_unavailable: true });
    await esClient.indices.delete({
      index: METRICS_TEST_INDEX_NAME_OTHER,
      ignore_unavailable: true,
    });
  }
);
