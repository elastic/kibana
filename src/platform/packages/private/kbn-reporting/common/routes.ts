/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const INTERNAL_PATH_PREFIX = '/internal/reporting';
export const INTERNAL_ROUTES = {
  MIGRATE: {
    MIGRATE_ILM_POLICY: INTERNAL_PATH_PREFIX + '/deprecations/migrate_ilm_policy',
    GET_ILM_POLICY_STATUS: INTERNAL_PATH_PREFIX + '/ilm_policy_status',
  },
  DIAGNOSE: {
    BROWSER: INTERNAL_PATH_PREFIX + '/diagnose/browser',
    SCREENSHOT: INTERNAL_PATH_PREFIX + '/diagnose/screenshot',
  },
  JOBS: {
    COUNT: INTERNAL_PATH_PREFIX + '/jobs/count',
    LIST: INTERNAL_PATH_PREFIX + '/jobs/list',
    INFO_PREFIX: INTERNAL_PATH_PREFIX + '/jobs/info', // docId is added to the final path
    DELETE_PREFIX: INTERNAL_PATH_PREFIX + '/jobs/delete', // docId is added to the final path
    DOWNLOAD_PREFIX: INTERNAL_PATH_PREFIX + '/jobs/download', // docId is added to the final path
  },
  SCHEDULED: {
    LIST: INTERNAL_PATH_PREFIX + '/scheduled/list',
    BULK_DISABLE: INTERNAL_PATH_PREFIX + '/scheduled/bulk_disable',
    BULK_DELETE: INTERNAL_PATH_PREFIX + '/scheduled/bulk_delete',
    BULK_ENABLE: INTERNAL_PATH_PREFIX + '/scheduled/bulk_enable',
  },
  HEALTH: INTERNAL_PATH_PREFIX + '/_health',
  GENERATE_PREFIX: INTERNAL_PATH_PREFIX + '/generate', // exportTypeId is added to the final path
  SCHEDULE_PREFIX: INTERNAL_PATH_PREFIX + '/schedule', // exportTypeId is added to the final path
};

const PUBLIC_PATH_PREFIX = '/api/reporting';
export const PUBLIC_ROUTES = {
  /**
   * Public endpoint for POST URL strings and automated report generation
   * exportTypeId is added to the final path
   */
  GENERATE_PREFIX: PUBLIC_PATH_PREFIX + `/generate`,
  JOBS: {
    /**
     * Public endpoint used by Watcher and automated report downloads
     * jobId is added to the final path
     */
    DOWNLOAD_PREFIX: PUBLIC_PATH_PREFIX + `/jobs/download`,
    /**
     * Public endpoint potentially used to delete a report after download in automation
     * jobId is added to the final path
     */
    DELETE_PREFIX: PUBLIC_PATH_PREFIX + `/jobs/delete`,
  },
};
