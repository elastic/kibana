/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const PLUGIN_ID = 'elasticsearchHome';

/** Gates the home page with integrated onboarding for the hosts that render it. Defaults to off. */
export const INTEGRATED_ONBOARDING_FEATURE_FLAG = 'elasticsearchHome.integratedOnboarding.enabled';

/**
 * Elasticsearch currently reports dense vector `value_count` as 0 on stateless
 * (https://github.com/elastic/elasticsearch/pull/158563), so this stat is
 * misleading. Keep the fetch and UI paths intact but disabled until we have a
 * replacement.
 */
export const VECTOR_COUNT_ENABLED = false;

export const HOME_PATHS = {
  home: '/',
  sampleApp: '/sample_app',
  guidedApi: '/guided_api',
  uploadFile: '/upload_file',
};

export const DEPLOYMENT_STATS_PATH = '/internal/elasticsearch_home/deployment_stats';

export const STARRED_DASHBOARDS_COUNT_PATH =
  '/internal/elasticsearch_home/starred_dashboards_count';

/** Creates the index and documents for one guided API example. */
export const GUIDED_API_INGEST_PATH = '/internal/elasticsearch_home/guided_api/ingest';

export const WORKFLOWS_STATS_PATH = '/api/workflows/stats';

/**
 * Elasticsearch feature capability exposing the index `monitor` privilege, so the home page can
 * decide whether to render the vector count tile before the stats request resolves. The feature is
 * registered under `PLUGIN_ID`, so this reads as
 * `capabilities.elasticsearchHome.canMonitorAllIndices`.
 */
export const CAN_MONITOR_ALL_INDICES_CAPABILITY = 'canMonitorAllIndices';
