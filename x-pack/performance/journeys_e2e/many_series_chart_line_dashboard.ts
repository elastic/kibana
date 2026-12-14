/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Journey } from '@kbn/journeys';
import { setupDashboardJourney } from '../utils/dashboard_journey';

export const journey = setupDashboardJourney({
  // call the journey constructor in this file so the name is set correctly
  journey: new Journey({
    // Failing: See https://github.com/elastic/kibana/issues/308804
    skipped: true,
    esArchives: ['x-pack/performance/es_archives/sample_data_ecommerce_large'],
    kbnArchives: ['x-pack/performance/kbn_archives/ecommerce_many_series_line_dashboard.json'],
  }),
  dashboardTitle: 'Many series line',
  visualizationCount: 1,
});
